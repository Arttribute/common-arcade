import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb'

export interface StoredDocument {
  version: number
  [key: string]: unknown
}
export interface DocumentStore {
  get<T extends StoredDocument>(
    partition: string,
    key: string,
    fields?: readonly string[],
  ): Promise<T | undefined>
  put(
    partition: string,
    key: string,
    document: StoredDocument,
    expectedVersion?: number,
  ): Promise<void>
  list<T extends StoredDocument>(
    partition: string,
    prefix?: string,
    fields?: readonly string[],
  ): Promise<T[]>
}

function cloneFields(document: StoredDocument, fields?: readonly string[]) {
  if (!fields?.length) return structuredClone(document)
  const selected: Record<string, unknown> = {}
  for (const field of fields) {
    const path = field.split('.')
    let value: unknown = document
    for (const part of path) {
      value =
        value && typeof value === 'object'
          ? (value as Record<string, unknown>)[part]
          : undefined
    }
    if (value === undefined) continue
    let target = selected
    for (const part of path.slice(0, -1))
      target = (target[part] ??= {}) as Record<string, unknown>
    target[path.at(-1)!] = value
  }
  return structuredClone(selected)
}

function projection(fields?: readonly string[]) {
  if (!fields?.length) return {}
  const names = new Map<string, string>()
  const paths = fields.map((field) =>
    ['document', ...field.split('.')]
      .map((part) => {
        if (!names.has(part)) names.set(part, `#field${names.size}`)
        return names.get(part)
      })
      .join('.'),
  )
  return {
    ProjectionExpression: paths.join(', '),
    ExpressionAttributeNames: Object.fromEntries(
      [...names].map(([part, alias]) => [alias, part]),
    ),
  }
}

export class StoreConflict extends Error {
  constructor() {
    super('This record changed. Reload before saving.')
    this.name = 'StoreConflict'
  }
}
export class MemoryDocumentStore implements DocumentStore {
  private documents = new Map<string, StoredDocument>()
  async get<T extends StoredDocument>(
    partition: string,
    key: string,
    fields?: readonly string[],
  ) {
    const document = this.documents.get(`${partition}|${key}`)
    return document === undefined
      ? undefined
      : (cloneFields(document, fields) as T)
  }
  async put(
    partition: string,
    key: string,
    document: StoredDocument,
    expectedVersion?: number,
  ) {
    const current = this.documents.get(`${partition}|${key}`)
    if (
      expectedVersion === undefined
        ? current !== undefined
        : current?.version !== expectedVersion
    )
      throw new StoreConflict()
    this.documents.set(`${partition}|${key}`, structuredClone(document))
  }
  async list<T extends StoredDocument>(
    partition: string,
    prefix = '',
    fields?: readonly string[],
  ) {
    return [...this.documents]
      .filter(([key]) => key.startsWith(`${partition}|${prefix}`))
      .map(([, value]) => cloneFields(value, fields) as T)
  }
}
export class DynamoDocumentStore implements DocumentStore {
  private client = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  })
  constructor(private table: string) {}
  async get<T extends StoredDocument>(
    partition: string,
    key: string,
    fields?: readonly string[],
  ) {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.table,
        Key: { pk: partition, sk: key },
        ConsistentRead: true,
        ...projection(fields),
      }),
    )
    return result.Item?.document as T | undefined
  }
  async put(
    partition: string,
    key: string,
    document: StoredDocument,
    expectedVersion?: number,
  ) {
    try {
      await this.client.send(
        new PutCommand({
          TableName: this.table,
          Item: { pk: partition, sk: key, document },
          ConditionExpression:
            expectedVersion === undefined
              ? 'attribute_not_exists(pk)'
              : '#d.#v = :v',
          ...(expectedVersion === undefined
            ? {}
            : {
                ExpressionAttributeNames: { '#d': 'document', '#v': 'version' },
                ExpressionAttributeValues: { ':v': expectedVersion },
              }),
        }),
      )
    } catch (error) {
      if (
        error instanceof Error &&
        error.name === 'ConditionalCheckFailedException'
      )
        throw new StoreConflict()
      throw error
    }
  }
  async list<T extends StoredDocument>(
    partition: string,
    prefix = '',
    fields?: readonly string[],
  ) {
    const documents: T[] = []
    const selected = projection(fields)
    let cursor: Record<string, unknown> | undefined
    do {
      const result = await this.client.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: prefix
            ? 'pk = :pk AND begins_with(sk, :prefix)'
            : 'pk = :pk',
          ExpressionAttributeValues: prefix
            ? { ':pk': partition, ':prefix': prefix }
            : { ':pk': partition },
          ConsistentRead: true,
          ExclusiveStartKey: cursor,
          ...selected,
        }),
      )
      documents.push(...(result.Items ?? []).map((item) => item.document as T))
      cursor = result.LastEvaluatedKey
    } while (cursor)
    return documents
  }
}
