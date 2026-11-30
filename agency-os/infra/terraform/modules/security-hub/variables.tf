variable "name_prefix" {
  description = "Prefix for the configuration policy name."
  type        = string
}

variable "organization_root_id" {
  description = "Organization root ID (r-...) the configuration policy is associated with, so every account (current and future) gets it."
  type        = string

  validation {
    condition     = can(regex("^r-[0-9a-z]{4,32}$", var.organization_root_id))
    error_message = "organization_root_id must look like r-xxxx."
  }
}

variable "linked_regions" {
  description = "Other regions whose findings are aggregated into the home region. Must be regions allowed by the region SCP."
  type        = list(string)
  default     = ["ap-southeast-1", "us-east-1"]

  validation {
    condition     = alltrue([for r in var.linked_regions : can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]$", r))])
    error_message = "linked_regions must be AWS region names."
  }
}

variable "standards" {
  description = "Security standards enabled in every account, as ARN suffixes after arn:<partition>:securityhub:<region>::. Verify the latest CIS version available in the home region during W0."
  type        = list(string)
  default = [
    "standards/aws-foundational-security-best-practices/v/1.0.0",
    "standards/cis-aws-foundations-benchmark/v/3.0.0",
  ]

  validation {
    condition     = length(var.standards) > 0 && alltrue([for s in var.standards : startswith(s, "standards/")])
    error_message = "standards must be a non-empty list of \"standards/...\" suffixes."
  }
}

variable "disabled_control_identifiers" {
  description = "Security Hub control IDs disabled organization-wide. Every entry needs a justification in a comment / ADR."
  type        = list(string)
  default     = []
}
