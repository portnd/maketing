variable "aws_service_access_principals" {
  description = "AWS service principals granted trusted access to the organization. The defaults are what the landing zone's security services need."
  type        = list(string)
  default = [
    "access-analyzer.amazonaws.com",
    "account.amazonaws.com",
    "cloudtrail.amazonaws.com",
    "config-multiaccountsetup.amazonaws.com",
    "config.amazonaws.com",
    "guardduty.amazonaws.com",
    "iam.amazonaws.com",
    "malware-protection.guardduty.amazonaws.com",
    "securityhub.amazonaws.com",
    "sso.amazonaws.com",
  ]

  validation {
    condition     = alltrue([for p in var.aws_service_access_principals : can(regex("^[a-z0-9.-]+\\.amazonaws\\.com$", p))])
    error_message = "Each service access principal must look like <service>.amazonaws.com."
  }
}

variable "enabled_policy_types" {
  description = "Organization policy types to enable on the root."
  type        = list(string)
  default     = ["SERVICE_CONTROL_POLICY", "RESOURCE_CONTROL_POLICY"]

  validation {
    condition = alltrue([for t in var.enabled_policy_types : contains([
      "AISERVICES_OPT_OUT_POLICY", "BACKUP_POLICY", "RESOURCE_CONTROL_POLICY",
      "SERVICE_CONTROL_POLICY", "TAG_POLICY", "CHATBOT_POLICY", "DECLARATIVE_POLICY_EC2",
    ], t)])
    error_message = "Unsupported organization policy type."
  }
}

variable "enable_centralized_root_access" {
  description = "Enable IAM centralized root access management (RootCredentialsManagement + RootSessions) so member accounts can run without root credentials. Requires iam.amazonaws.com trusted access."
  type        = bool
  default     = true
}

variable "tags" {
  description = "Tags applied to every taggable resource in this module (merged with provider default_tags)."
  type        = map(string)
  default     = {}
}
