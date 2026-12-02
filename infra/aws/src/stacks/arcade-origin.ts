import {
  CfnMapping,
  CfnOutput,
  CfnParameter,
  Fn,
  type CfnResource,
} from 'aws-cdk-lib'
import * as ec2 from 'aws-cdk-lib/aws-ec2'
import type { CfnDistribution, Distribution } from 'aws-cdk-lib/aws-cloudfront'
import type {
  ApplicationLoadBalancer,
  CfnLoadBalancer,
} from 'aws-cdk-lib/aws-elasticloadbalancingv2'
import type { Construct } from 'constructs'

export function addArcadeOriginIpv6Network(
  scope: Construct,
  vpc: ec2.Vpc,
): CfnResource[] {
  const gatewayId = vpc.internetGatewayId
  if (!gatewayId)
    throw new Error('Arcade origin subnets require an internet gateway')
  const block = new ec2.CfnVPCCidrBlock(scope, 'ArcadeOriginVpcIpv6', {
    vpcId: vpc.vpcId,
    amazonProvidedIpv6CidrBlock: true,
  })
  const cfnVpc = vpc.node.defaultChild as ec2.CfnVPC
  const cidrs = Fn.cidr(
    Fn.select(0, cfnVpc.attrIpv6CidrBlocks),
    vpc.publicSubnets.length,
    '64',
  )
  return vpc.publicSubnets.flatMap((subnet, index) => {
    const label = index + 1
    const association = new ec2.CfnSubnetCidrBlock(
      scope,
      `ArcadeOriginSubnet${label}Ipv6`,
      {
        subnetId: subnet.subnetId,
        ipv6CidrBlock: Fn.select(index, cidrs),
      },
    )
    association.addResourceDependency(block)
    const route = new ec2.CfnRoute(scope, `ArcadeOriginRoute${label}Ipv6`, {
      destinationIpv6CidrBlock: '::/0',
      routeTableId: subnet.routeTable.routeTableId,
      gatewayId,
    })
    route.addResourceDependency(association)
    route.node.addDependency(vpc.internetConnectivityEstablished)
    return [association, route]
  })
}

export function configureArcadeOrigin(
  scope: Construct,
  loadBalancer: ApplicationLoadBalancer,
  distribution: Distribution,
  network: CfnResource[] = [],
) {
  const mode = new CfnParameter(scope, 'OriginNetworkMode', {
    type: 'String',
    default: 'ipv6-only',
    allowedValues: ['ipv4', 'dualstack', 'ipv6-origin', 'ipv6-only'],
  })
  new CfnOutput(scope, 'OriginNetworkModeActive', {
    description: 'Addressing mode for CloudFront and the Arcade origin',
    value: mode.valueAsString,
  })
  const addressing = new CfnMapping(scope, 'ArcadeOriginAddressTypes', {
    mapping: {
      ipv4: { LoadBalancer: 'ipv4', Origin: 'ipv4' },
      dualstack: { LoadBalancer: 'dualstack', Origin: 'ipv4' },
      'ipv6-origin': { LoadBalancer: 'dualstack', Origin: 'ipv6' },
      'ipv6-only': {
        LoadBalancer: 'dualstack-without-public-ipv4',
        Origin: 'ipv6',
      },
    },
  })
  const balancer = loadBalancer.node.defaultChild as CfnLoadBalancer
  balancer.ipAddressType = addressing.findInMap(
    mode.valueAsString,
    'LoadBalancer',
  )
  for (const dependency of network) balancer.addResourceDependency(dependency)
  const origins = distribution.node.defaultChild as CfnDistribution
  origins.addPropertyOverride(
    'DistributionConfig.Origins.0.CustomOriginConfig.IpAddressType',
    addressing.findInMap(mode.valueAsString, 'Origin'),
  )
  const cloudFrontSources = ec2.PrefixList.fromLookup(
    scope,
    'CloudFrontIpv6OriginSources',
    {
      prefixListName: 'com.amazonaws.global.ipv6.cloudfront.origin-facing',
    },
  )
  const [securityGroup] = loadBalancer.connections.securityGroups
  if (!securityGroup)
    throw new Error('Arcade origin load balancer requires a security group')
  new ec2.CfnSecurityGroupIngress(scope, 'ArcadeCloudFrontOriginIpv6', {
    groupId: securityGroup.securityGroupId,
    sourcePrefixListId: cloudFrontSources.prefixListId,
    ipProtocol: 'tcp',
    fromPort: 80,
    toPort: 80,
    description: 'CloudFront IPv6 origin traffic',
  })
}
