variable "trail_name" {
  description = "Organization trail name. Must match the name the log-archive bucket/key policies were built for."
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9][A-Za-z0-9._-]{2,127}$", var.trail_name))
    error_message = "trail_name must be 3-128 chars: letters, digits, '.', '_' or '-'."
  }
}

variable "s3_bucket_name" {
  description = "Log-archive bucket that receives the trail (created by live/log-archive)."
  type        = string
}

variable "kms_key_arn" {
  description = "Log-archive KMS key that encrypts trail log files (created by live/log-archive)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[a-f0-9-]+$", var.kms_key_arn))
    error_message = "kms_key_arn must be a KMS key ARN."
  }
}

variable "enable_cloudwatch_logs" {
  description = "Also deliver the trail to an encrypted CloudWatch Logs group in the management account (for metric filters / alarms, CIS 4.x)."
  type        = bool
  default     = true
}

variable "cloudwatch_log_retention_days" {
  description = "Retention of the CloudWatch Logs copy (the S3 copy is the system of record)."
  type        = number
  default     = 365

  validation {
    condition     = contains([365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.cloudwatch_log_retention_days)
    error_message = "Use a CloudWatch Logs retention value of at least 365 days."
  }
}

variable "enable_insights" {
  description = "Enable CloudTrail Insights (API call / error rate anomalies). Extra cost."
  type        = bool
  default     = false
}

variable "tags" {
  description = "Tags applied to every taggable resource."
  type        = map(string)
  default     = {}
}
