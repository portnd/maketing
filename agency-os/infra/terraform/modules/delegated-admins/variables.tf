variable "security_account_id" {
  description = "Account that becomes delegated administrator for GuardDuty, Security Hub, AWS Config and IAM Access Analyzer."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.security_account_id))
    error_message = "security_account_id must be a 12-digit AWS account ID."
  }
}

variable "guardduty_finding_publishing_frequency" {
  description = "How often GuardDuty publishes updated findings from the management account detector."
  type        = string
  default     = "FIFTEEN_MINUTES"

  validation {
    condition     = contains(["FIFTEEN_MINUTES", "ONE_HOUR", "SIX_HOURS"], var.guardduty_finding_publishing_frequency)
    error_message = "Must be FIFTEEN_MINUTES, ONE_HOUR or SIX_HOURS."
  }
}
