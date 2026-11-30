variable "name_prefix" {
  description = "Prefix for resource names."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,15}$", var.name_prefix))
    error_message = "name_prefix must be 2-16 chars: lowercase letters, digits, hyphens."
  }
}

variable "state_admin_principal_arns" {
  description = "IAM principal ARN patterns allowed to read/write Terraform state (e.g. the Identity Center AdministratorAccess role and the CI deploy role). Everyone else is denied object access, even within the account."
  type        = list(string)

  validation {
    condition     = length(var.state_admin_principal_arns) > 0 && alltrue([for a in var.state_admin_principal_arns : can(regex("^arn:aws[a-z-]*:(iam|sts)::[0-9]{12}:", a))])
    error_message = "state_admin_principal_arns must be a non-empty list of IAM/STS ARN patterns scoped to an account ID."
  }
}

variable "noncurrent_version_retention_days" {
  description = "How long old state versions are kept (recovery window)."
  type        = number
  default     = 365
}

variable "tags" {
  description = "Tags applied to every taggable resource."
  type        = map(string)
  default     = {}
}
