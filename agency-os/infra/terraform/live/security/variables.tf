variable "account_id" {
  description = "Security account ID (output account_ids[\"security\"] of live/management)."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "account_id must be a 12-digit AWS account ID."
  }
}

variable "region" {
  description = "Home region of the landing zone."
  type        = string
  # ACTION_PLAN A8: Thailand (ap-southeast-7) is the target. Availability of every
  # service we need (Aurora PostgreSQL + pgvector, ElastiCache Valkey, ECS Fargate,
  # WAF, Bedrock, Security Hub central configuration, GuardDuty protection plans,
  # IAM Identity Center) MUST be verified in W0. Fallback: ap-southeast-1 (Singapore).
  default = "ap-southeast-7"

  validation {
    condition     = contains(["ap-southeast-7", "ap-southeast-1"], var.region)
    error_message = "region must be ap-southeast-7 (primary) or ap-southeast-1 (fallback)."
  }
}

variable "assume_role_name" {
  description = "IAM role assumed in the target account (created by Organizations in every new account). Replace with a dedicated, least-privilege Terraform role once CI/OIDC exists."
  type        = string
  default     = "OrganizationAccountAccessRole"

  validation {
    condition     = var.assume_role_name == null || can(regex("^[\\w+=,.@-]{1,64}$", var.assume_role_name))
    error_message = "assume_role_name must be null or a valid IAM role name."
  }
}

variable "name_prefix" {
  description = "Short prefix for resource names (lowercase)."
  type        = string
  default     = "agencyos"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,15}$", var.name_prefix))
    error_message = "name_prefix must be 2-16 chars: lowercase letters, digits, hyphens."
  }
}

variable "tags" {
  description = "Extra tags merged into the provider default_tags."
  type        = map(string)
  default     = {}
}

variable "monthly_budget_usd" {
  description = "Monthly cost budget for this account (USD)."
  type        = number

  validation {
    condition     = var.monthly_budget_usd > 0
    error_message = "monthly_budget_usd must be positive."
  }
}

variable "budget_alert_emails" {
  description = "Recipients of budget alerts (shared finance/ops mailbox)."
  type        = list(string)

  validation {
    condition     = length(var.budget_alert_emails) > 0 && alltrue([for e in var.budget_alert_emails : can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", e))])
    error_message = "budget_alert_emails must contain at least one valid e-mail address."
  }
}

variable "security_contact" {
  description = "Security alternate contact for this account (Security Hub Account.1). null skips it."
  type = object({
    name  = string
    title = string
    email = string
    phone = string
  })
  default = null
}

variable "config_bucket_name" {
  description = "Central AWS Config bucket (output config_bucket_name of live/log-archive)."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$", var.config_bucket_name))
    error_message = "config_bucket_name must be a valid S3 bucket name."
  }
}

variable "config_kms_key_arn" {
  description = "KMS key for AWS Config delivery (output config_kms_key_arn of live/log-archive)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[a-f0-9-]+$", var.config_kms_key_arn))
    error_message = "config_kms_key_arn must be a KMS key ARN."
  }
}

variable "organization_root_id" {
  description = "Output organization_root_id of live/management."
  type        = string

  validation {
    condition     = can(regex("^r-[0-9a-z]{4,32}$", var.organization_root_id))
    error_message = "organization_root_id must look like r-xxxx."
  }
}

variable "securityhub_linked_regions" {
  description = "Regions aggregated into the home region by Security Hub (the home region is removed automatically)."
  type        = list(string)
  default     = ["ap-southeast-7", "ap-southeast-1", "us-east-1"]
}

variable "securityhub_standards" {
  description = "Security Hub standards (ARN suffixes). Defaults: AWS FSBP v1.0.0 + CIS AWS Foundations v3.0.0."
  type        = list(string)
  default = [
    "standards/aws-foundational-security-best-practices/v/1.0.0",
    "standards/cis-aws-foundations-benchmark/v/3.0.0",
  ]
}
