variable "bucket_name" {
  description = "Globally unique bucket name."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$", var.bucket_name)) && !can(regex("\\.\\.", var.bucket_name))
    error_message = "bucket_name must be a valid S3 bucket name (3-63 chars, lowercase)."
  }
}

variable "kms_key_arn" {
  description = "Customer-managed KMS key used for SSE-KMS default encryption."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[a-f0-9-]+$", var.kms_key_arn))
    error_message = "kms_key_arn must be a KMS key ARN."
  }
}

variable "access_log_bucket_name" {
  description = "Bucket that receives S3 server access logs for this bucket."
  type        = string
}

variable "service_policy_json" {
  description = "Additional bucket-policy statements (JSON) granting the AWS services that write here (CloudTrail, Config, ...). TLS-only statements are always added."
  type        = string
  default     = null
}

variable "object_lock_mode" {
  description = "Object Lock default retention mode. GOVERNANCE can be bypassed only with s3:BypassGovernanceRetention (denied below); COMPLIANCE cannot be shortened by anyone, including root. Switch to COMPLIANCE once the setup has been verified."
  type        = string
  default     = "GOVERNANCE"

  validation {
    condition     = contains(["GOVERNANCE", "COMPLIANCE"], var.object_lock_mode)
    error_message = "object_lock_mode must be GOVERNANCE or COMPLIANCE."
  }
}

variable "object_lock_retention_days" {
  description = "Object Lock default retention in days (immutability window)."
  type        = number
  default     = 365

  validation {
    condition     = var.object_lock_retention_days >= 1 && var.object_lock_retention_days <= 36500
    error_message = "object_lock_retention_days must be between 1 and 36500."
  }
}

variable "glacier_transition_days" {
  description = "Days after which objects move to Glacier Instant Retrieval."
  type        = number
  default     = 90
}

variable "expiration_days" {
  description = "Days after which current objects expire. Must exceed object_lock_retention_days."
  type        = number
  default     = 2557 # ~7 years (SOC 2 / ISO 27001 friendly)

  validation {
    condition     = var.expiration_days >= 365
    error_message = "Keep audit logs for at least 365 days."
  }
}

variable "noncurrent_version_expiration_days" {
  description = "Days after which non-current object versions expire."
  type        = number
  default     = 90
}

variable "tags" {
  description = "Tags applied to the bucket."
  type        = map(string)
  default     = {}
}
