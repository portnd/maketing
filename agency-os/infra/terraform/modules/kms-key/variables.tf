variable "alias_name" {
  description = "Alias without the \"alias/\" prefix."
  type        = string

  validation {
    condition     = can(regex("^[a-zA-Z0-9/_-]{1,250}$", var.alias_name)) && !startswith(var.alias_name, "aws/")
    error_message = "alias_name must be alphanumeric, '/', '_' or '-', and must not start with aws/."
  }
}

variable "description" {
  description = "Human-readable purpose of the key."
  type        = string
}

variable "service_policy_json" {
  description = "Additional key-policy statements (JSON policy document) granting the AWS services / principals that use this key. The key-administration statement for the owning account is always added."
  type        = string
  default     = null
}

variable "deletion_window_in_days" {
  description = "Waiting period before a scheduled key deletion completes."
  type        = number
  default     = 30

  validation {
    condition     = var.deletion_window_in_days >= 7 && var.deletion_window_in_days <= 30
    error_message = "deletion_window_in_days must be between 7 and 30."
  }
}

variable "rotation_period_in_days" {
  description = "Automatic key-material rotation period."
  type        = number
  default     = 365

  validation {
    condition     = var.rotation_period_in_days >= 90 && var.rotation_period_in_days <= 2560
    error_message = "rotation_period_in_days must be between 90 and 2560."
  }
}

variable "tags" {
  description = "Tags applied to the key."
  type        = map(string)
  default     = {}
}
