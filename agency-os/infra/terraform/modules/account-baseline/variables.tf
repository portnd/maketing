variable "name_prefix" {
  description = "Prefix for resource names."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,15}$", var.name_prefix))
    error_message = "name_prefix must be 2-16 chars: lowercase letters, digits, hyphens."
  }
}

variable "account_label" {
  description = "Short label of this account (management, security, log-archive, dev, ...), used in names."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,30}$", var.account_label))
    error_message = "account_label must be lowercase letters, digits and hyphens."
  }
}

variable "access_analyzer_type" {
  description = "ACCOUNT for a per-account analyzer, ORGANIZATION in the Access Analyzer delegated-admin (security) account."
  type        = string
  default     = "ACCOUNT"

  validation {
    condition     = contains(["ACCOUNT", "ORGANIZATION"], var.access_analyzer_type)
    error_message = "access_analyzer_type must be ACCOUNT or ORGANIZATION."
  }
}

variable "ebs_default_kms_key_arn" {
  description = "Optional customer-managed KMS key for EBS default encryption. null uses the AWS-managed aws/ebs key (encryption is on either way)."
  type        = string
  default     = null

  validation {
    condition     = var.ebs_default_kms_key_arn == null || can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[a-f0-9-]+$", var.ebs_default_kms_key_arn))
    error_message = "ebs_default_kms_key_arn must be null or a KMS key ARN."
  }
}

variable "monthly_budget_usd" {
  description = "Monthly cost budget for this account in USD."
  type        = number

  validation {
    condition     = var.monthly_budget_usd > 0
    error_message = "monthly_budget_usd must be positive."
  }
}

variable "budget_alert_emails" {
  description = "E-mail addresses notified at 80% actual and 100% forecasted spend. Use a shared finance/ops mailbox."
  type        = list(string)

  validation {
    condition     = length(var.budget_alert_emails) > 0 && alltrue([for e in var.budget_alert_emails : can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", e))])
    error_message = "budget_alert_emails must contain at least one valid e-mail address."
  }
}

variable "security_contact" {
  description = "Security alternate contact AWS uses for security notifications (Security Hub control Account.1). null skips it."
  type = object({
    name  = string
    title = string
    email = string
    phone = string
  })
  default = null

  validation {
    condition     = var.security_contact == null || can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.security_contact.email))
    error_message = "security_contact.email must be a valid e-mail address."
  }

  validation {
    condition     = var.security_contact == null || can(regex("^\\+[0-9][0-9 ()-]{6,24}$", var.security_contact.phone))
    error_message = "security_contact.phone must be in international format, e.g. +66 2 123 4567."
  }
}

variable "tags" {
  description = "Tags applied to every taggable resource."
  type        = map(string)
  default     = {}
}
