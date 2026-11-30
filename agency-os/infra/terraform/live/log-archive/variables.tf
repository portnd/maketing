variable "account_id" {
  description = "Log-archive account ID (output account_ids[\"log-archive\"] of live/management)."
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

variable "organization_id" {
  description = "Organization ID (output organization_id of live/management)."
  type        = string

  validation {
    condition     = can(regex("^o-[a-z0-9]{10,32}$", var.organization_id))
    error_message = "organization_id must look like o-xxxxxxxxxx."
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

variable "management_account_id" {
  description = "Management account ID (owner of the organization trail)."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.management_account_id))
    error_message = "management_account_id must be a 12-digit AWS account ID."
  }
}

variable "security_account_id" {
  description = "Security account ID (granted read/decrypt on the logs for investigations)."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.security_account_id))
    error_message = "security_account_id must be a 12-digit AWS account ID."
  }
}

variable "object_lock_mode" {
  description = "Object Lock mode of the log buckets. Start with GOVERNANCE; switch to COMPLIANCE once the setup is verified (COMPLIANCE cannot be undone)."
  type        = string
  default     = "GOVERNANCE"

  validation {
    condition     = contains(["GOVERNANCE", "COMPLIANCE"], var.object_lock_mode)
    error_message = "object_lock_mode must be GOVERNANCE or COMPLIANCE."
  }
}

variable "object_lock_retention_days" {
  description = "Immutability window for log objects."
  type        = number
  default     = 365
}

variable "log_expiration_days" {
  description = "Total retention of CloudTrail / Config logs (default ~7 years)."
  type        = number
  default     = 2557
}
