variable "account_id" {
  description = "Management account ID (owner of the organization trail)."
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
  description = "Optional IAM role to assume in the management account. null = use the caller's credentials directly (Identity Center AdministratorAccess session)."
  type        = string
  default     = null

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

variable "cloudtrail_name" {
  description = "Organization trail name. MUST be identical in live/log-archive and live/management-logging (policies are scoped to the trail ARN)."
  type        = string
  default     = "agencyos-org-trail"

  validation {
    condition     = can(regex("^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$", var.cloudtrail_name))
    error_message = "cloudtrail_name must be 3-128 chars: letters, digits, '.', '_' or '-'."
  }
}

variable "cloudtrail_bucket_name" {
  description = "Output cloudtrail_bucket_name of live/log-archive."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$", var.cloudtrail_bucket_name))
    error_message = "cloudtrail_bucket_name must be a valid S3 bucket name."
  }
}

variable "cloudtrail_kms_key_arn" {
  description = "Output cloudtrail_kms_key_arn of live/log-archive."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[a-f0-9-]+$", var.cloudtrail_kms_key_arn))
    error_message = "cloudtrail_kms_key_arn must be a KMS key ARN."
  }
}

variable "enable_cloudtrail_cloudwatch_logs" {
  description = "Also send the organization trail to an encrypted CloudWatch Logs group (for metric-filter alarms)."
  type        = bool
  default     = true
}
