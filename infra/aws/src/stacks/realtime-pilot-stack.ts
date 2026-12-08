import {
  Aws,
  CfnCondition,
  CfnOutput,
  CfnParameter,
  Duration,
  Fn,
  IgnoreMode,
  Stack,
  Token,
  type StackProps,
} from 'aws-cdk-lib'
import * as ec2 from 'aws-cdk-lib/aws-ec2'
import * as ecs from 'aws-cdk-lib/aws-ecs'
import * as patterns from 'aws-cdk-lib/aws-ecs-patterns'
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront'
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins'
import type { ITable } from 'aws-cdk-lib/aws-dynamodb'
import type {
  CfnListener,
  CfnLoadBalancer,
  CfnTargetGroup,
} from 'aws-cdk-lib/aws-elasticloadbalancingv2'
import * as logs from 'aws-cdk-lib/aws-logs'
import { DockerImageAsset, Platform } from 'aws-cdk-lib/aws-ecr-assets'
import type { Construct } from 'constructs'
import { resolve } from 'node:path'
import type { DeploymentStage } from '../config.js'
import {
  addArcadeOriginIpv6Network,
  configureArcadeOrigin,
} from './arcade-origin.js'

export interface RealtimePilotStackProps extends StackProps {
  readonly table: ITable
  readonly stage: DeploymentStage
  readonly corsOrigins: string
}

/**
 * Single-task ALB/ECS proof for the v0alpha1 realtime contract.
 *
 * It intentionally does not scale above one task while the local platform uses
 * process memory. Durable placement, ownership leases, replay storage, TLS and
 * regional routing are production gates rather than hidden assumptions here.
 */
export class RealtimePilotStack extends Stack {
  readonly publicBaseUrl: string
  constructor(scope: Construct, id: string, props: RealtimePilotStackProps) {
    super(scope, id, props)

    const vpc = new ec2.Vpc(this, 'RealtimeVpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        {
          name: 'public',
          subnetType: ec2.SubnetType.PUBLIC,
          cidrMask: 24,
        },
      ],
    })
    const cluster = new ecs.Cluster(this, 'RealtimeCluster', {
      clusterName: `common-arcade-${props.stage}`,
      containerInsightsV2: ecs.ContainerInsights.DISABLED,
      vpc,
    })
    const image = new DockerImageAsset(this, 'LocalStackImage', {
      directory: resolve(import.meta.dirname, '../../../..'),
      exclude: [
        '.git/**',
        '**/.next/**',
        '**/.turbo/**',
        '**/cdk.out/**',
        '**/dist/**',
        '**/node_modules/**',
      ],
      file: 'apps/realtime-gateway/Dockerfile',
      ignoreMode: IgnoreMode.GLOB,
      platform: Platform.LINUX_AMD64,
    })
    const service = new patterns.ApplicationLoadBalancedFargateService(
      this,
      'RealtimePilot',
      {
        assignPublicIp: true,
        circuitBreaker: { rollback: true },
        cluster,
        // Concurrent sandboxed games saturated the former half-vCPU worker.
        cpu: 2048,
        desiredCount: 1,
        healthCheckGracePeriod: Duration.seconds(30),
        memoryLimitMiB: 4096,
        minHealthyPercent: 0,
        maxHealthyPercent: 100,
        publicLoadBalancer: true,
        taskImageOptions: {
          image: ecs.ContainerImage.fromDockerImageAsset(image),
          containerName: 'arcade-local-stack',
          containerPort: 4100,
          environment: {
            ARCADE_ENV: props.stage,
            ARCADE_STUDIO_TABLE: props.table.tableName,
            COMMONS_IDENTITY_ISSUER: 'https://auth.agentcommons.io/api/auth',
            // Agent Commons agents build games in the creator's own Studio.
            ARCADE_COMMONS_DELEGATES:
              'svc_agent_commons,cc_RBRUmRW_xuLlvomCG-G8rviasnt2jyAJ',
            HOST: '0.0.0.0',
            PORT: '4100',
            ARCADE_CORS_ORIGINS: props.corsOrigins,
          },
          logDriver: ecs.LogDrivers.awsLogs({
            streamPrefix: 'common-arcade-realtime',
            logRetention: logs.RetentionDays.ONE_MONTH,
          }),
        },
      },
    )
    // The L3 pattern does not expose this ECS setting. Keep a single match owner.
    const cfnService = service.service.node.defaultChild as ecs.CfnService
    cfnService.availabilityZoneRebalancing = 'DISABLED'
    props.table.grantReadWriteData(service.taskDefinition.taskRole)
    service.targetGroup.configureHealthCheck({
      healthyHttpCodes: '200',
      interval: Duration.seconds(30),
      path: '/healthz',
      timeout: Duration.seconds(5),
    })
    // With one authoritative owner, a five-minute drain only extends downtime.
    service.targetGroup.setAttribute(
      'deregistration_delay.timeout_seconds',
      '30',
    )
    service.loadBalancer.setAttribute('idle_timeout.timeout_seconds', '300')

    const distribution = new cloudfront.Distribution(
      this,
      'RealtimeDistribution',
      {
        comment: `Common Arcade ${props.stage} HTTPS/WSS pilot`,
        defaultBehavior: {
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          compress: false,
          origin: new origins.LoadBalancerV2Origin(service.loadBalancer, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
            // CloudFront's default 30s origin timeout is shorter than a
            // publish, a recording upload or a studio poll behind a cold
            // task. 60s is the ceiling without a service quota increase;
            // work that can outlast it runs as a job, not a request.
            readTimeout: Duration.seconds(60),
            keepaliveTimeout: Duration.seconds(60),
          }),
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER,
          viewerProtocolPolicy:
            cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        },
        enabled: true,
        httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
        priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      },
    )

    const stagingAwake =
      props.stage === 'staging'
        ? this.configureStagingRuntime(service, distribution, cfnService)
        : undefined
    if (
      props.stage === 'development' &&
      this.region === 'eu-west-1' &&
      !Token.isUnresolved(this.account)
    ) {
      configureArcadeOrigin(
        this,
        service.loadBalancer,
        distribution,
        addArcadeOriginIpv6Network(this, vpc),
      )
    }
    const publicBaseUrl = `https://${distribution.distributionDomainName}`
    this.publicBaseUrl = publicBaseUrl
    const realtimeUrl = `wss://${distribution.distributionDomainName}/realtime`
    service.taskDefinition.defaultContainer?.addEnvironment(
      'ARCADE_PUBLIC_BASE_URL',
      publicBaseUrl,
    )
    service.taskDefinition.defaultContainer?.addEnvironment(
      'ARCADE_REALTIME_URL',
      realtimeUrl,
    )

    new CfnOutput(this, 'PilotHttpUrl', {
      condition: stagingAwake,
      value: `http://${service.loadBalancer.loadBalancerDnsName}`,
      description:
        'Development-only ALB endpoint; add managed TLS before staging.',
    })
    new CfnOutput(this, 'PilotRealtimeUrl', {
      condition: stagingAwake,
      value: `ws://${service.loadBalancer.loadBalancerDnsName}/realtime`,
      description: 'Development-only WebSocket endpoint.',
    })
    new CfnOutput(this, 'PublicApiUrl', {
      value: publicBaseUrl,
      description: 'CloudFront HTTPS endpoint for the development pilot.',
    })
    new CfnOutput(this, 'PublicRealtimeUrl', {
      value: realtimeUrl,
      description: 'CloudFront WSS endpoint for the development pilot.',
    })
  }

  private configureStagingRuntime(
    service: patterns.ApplicationLoadBalancedFargateService,
    distribution: cloudfront.Distribution,
    cfnService: ecs.CfnService,
  ): CfnCondition {
    const enabled = new CfnParameter(this, 'StagingRealtimeEnabled', {
      type: 'String',
      allowedValues: ['true', 'false'],
      default: 'false',
      description:
        'Run the staging realtime task and load balancer for testing.',
    })
    const awake = new CfnCondition(this, 'StagingRealtimeAwake', {
      expression: Fn.conditionEquals(enabled.valueAsString, 'true'),
    })
    const loadBalancer = service.loadBalancer.node
      .defaultChild as CfnLoadBalancer
    const listener = service.listener.node.defaultChild as CfnListener
    const targetGroup = service.targetGroup.node.defaultChild as CfnTargetGroup
    for (const resource of [loadBalancer, listener, targetGroup, cfnService]) {
      resource.cfnOptions.condition = awake
    }
    for (const output of service.node.findAll()) {
      if (output instanceof CfnOutput) output.condition = awake
    }

    const asleepResponse = new cloudfront.Function(
      this,
      'StagingAsleepResponse',
      {
        runtime: cloudfront.FunctionRuntime.JS_2_0,
        code: cloudfront.FunctionCode.fromInline(`
function handler() {
  return {
    statusCode: 503,
    statusDescription: 'Staging realtime is paused',
    headers: {
      'content-type': { value: 'application/json' },
      'cache-control': { value: 'no-store' },
      'retry-after': { value: '60' }
    },
    body: '{"code":"staging_realtime_paused"}'
  };
}
`),
      },
    )
    const cfnDistribution = distribution.node
      .defaultChild as cloudfront.CfnDistribution
    // CloudFront requires an origin even when the viewer function answers all requests.
    cfnDistribution.addPropertyOverride(
      'DistributionConfig.Origins.0.DomainName',
      Fn.conditionIf(
        awake.logicalId,
        service.loadBalancer.loadBalancerDnsName,
        Fn.sub('s3.${AWS::Region}.${AWS::URLSuffix}'),
      ),
    )
    cfnDistribution.addPropertyOverride(
      'DistributionConfig.DefaultCacheBehavior.FunctionAssociations',
      Fn.conditionIf(awake.logicalId, Aws.NO_VALUE, [
        {
          EventType: 'viewer-request',
          FunctionARN: asleepResponse.functionArn,
        },
      ]),
    )
    return awake
  }
}
