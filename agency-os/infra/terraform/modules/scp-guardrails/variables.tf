variable "name_prefix" {
  description = "Prefix for policy names."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,15}$", var.name_prefix))
    error_message = "name_prefix must be 2-16 chars: lowercase letters, digits, hyphens."
  }
}

variable "target_ids" {
  description = "Where to attach the guardrails: map of a static key (e.g. \"root\") to an organization root or OU ID. Keys must be static so plans work before IDs are known."
  type        = map(string)

  validation {
    condition     = alltrue([for id in values(var.target_ids) : can(regex("^(r-[0-9a-z]{4,32}|ou-[0-9a-z]{4,32}-[a-z0-9]{8,32})$", id))])
    error_message = "Each target must be an organization root ID (r-...) or OU ID (ou-...)."
  }
}

variable "allowed_regions" {
  description = "Regions where regional API calls are allowed. ap-southeast-7 (Thailand, primary), ap-southeast-1 (Singapore, fallback), us-east-1 (needed by global services: IAM, CloudFront, ACM for CloudFront, WAF global, billing)."
  type        = list(string)
  default     = ["ap-southeast-7", "ap-southeast-1", "us-east-1"]

  validation {
    condition     = length(var.allowed_regions) > 0 && alltrue([for r in var.allowed_regions : can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]$", r))])
    error_message = "allowed_regions must be a non-empty list of AWS region names."
  }
}

variable "exempt_principal_arns" {
  description = <<-EOT
    IAM principal ARN patterns exempt from the "protect security services" and
    "region allow-list" guardrails, i.e. the roles the landing-zone Terraform runs
    as in member accounts. Keep this list minimal and only include roles that
    are themselves tightly controlled (assumable only from the management
    account / CI with MFA or OIDC).
  EOT
  type        = list(string)
  default     = ["arn:aws:iam::*:role/OrganizationAccountAccessRole"]

  validation {
    condition     = alltrue([for a in var.exempt_principal_arns : can(regex("^arn:aws[a-z-]*:iam::(\\*|[0-9]{12}):role/", a))])
    error_message = "Exempt principals must be IAM role ARN patterns (arn:aws:iam::<account|*>:role/...)."
  }
}

variable "global_service_actions" {
  description = "Actions excluded from the region allow-list because they are served from a global/us-east-1 endpoint (based on the AWS Control Tower region-deny control)."
  type        = list(string)
  default = [
    "a4b:*", "access-analyzer:*", "account:*", "acm:*", "aws-marketplace-management:*",
    "aws-marketplace:*", "aws-portal:*", "billing:*", "budgets:*", "ce:*", "chime:*",
    "cloudfront:*", "config:*", "consolidatedbilling:*", "cur:*", "directconnect:*",
    "ec2:DescribeRegions", "ec2:DescribeTransitGateways", "ec2:DescribeVpnGateways",
    "fms:*", "freetier:*", "globalaccelerator:*", "health:*", "iam:*", "identitystore:*",
    "importexport:*", "invoicing:*", "kms:*", "networkmanager:*", "organizations:*",
    "payments:*", "pricing:*", "route53-recovery-cluster:*",
    "route53-recovery-control-config:*", "route53-recovery-readiness:*", "route53:*",
    "route53domains:*", "s3:CreateMultiRegionAccessPoint", "s3:GetAccountPublic*",
    "s3:ListAllMyBuckets", "s3:ListMultiRegionAccessPoints", "s3:PutAccountPublic*",
    "shield:*", "sso:*", "sts:*", "support:*", "tax:*", "trustedadvisor:*",
    "waf-regional:*", "waf:*", "wafv2:*", "wellarchitected:*",
  ]
}

variable "tags" {
  description = "Tags applied to every policy."
  type        = map(string)
  default     = {}
}
