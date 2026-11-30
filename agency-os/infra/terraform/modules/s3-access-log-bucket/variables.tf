variable "bucket_name" {
  description = "Globally unique bucket name for S3 server access logs."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$", var.bucket_name)) && !can(regex("\\.\\.", var.bucket_name))
    error_message = "bucket_name must be a valid S3 bucket name (3-63 chars, lowercase)."
  }
}

variable "source_bucket_arns" {
  description = "ARNs (or ARN patterns) of buckets allowed to deliver access logs here."
  type        = list(string)
}

variable "expiration_days" {
  description = "Days after which access-log objects expire."
  type        = number
  default     = 400

  validation {
    condition     = var.expiration_days >= 365
    error_message = "Keep access logs for at least 365 days."
  }
}

variable "glacier_transition_days" {
  description = "Days after which access-log objects move to Glacier Instant Retrieval."
  type        = number
  default     = 90
}

variable "tags" {
  description = "Tags applied to the bucket."
  type        = map(string)
  default     = {}
}
