variable "s3_bucket_name" {
  description = "Central Config bucket in the log-archive account."
  type        = string
}

variable "s3_kms_key_arn" {
  description = "Log-archive KMS key used to encrypt Config snapshots/history."
  type        = string

  validation {
    condition     = can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[a-f0-9-]+$", var.s3_kms_key_arn))
    error_message = "s3_kms_key_arn must be a KMS key ARN."
  }
}

variable "include_global_resource_types" {
  description = "Record global resources (IAM, ...). True only in the home region, otherwise they are recorded multiple times."
  type        = bool
  default     = true
}

variable "create_service_linked_role" {
  description = "Create AWSServiceRoleForConfig. Set false if it already exists in the account (e.g. created by another tool)."
  type        = bool
  default     = true
}

variable "snapshot_delivery_frequency" {
  description = "Configuration snapshot delivery frequency."
  type        = string
  default     = "TwentyFour_Hours"

  validation {
    condition     = contains(["One_Hour", "Three_Hours", "Six_Hours", "Twelve_Hours", "TwentyFour_Hours"], var.snapshot_delivery_frequency)
    error_message = "Invalid snapshot_delivery_frequency."
  }
}
