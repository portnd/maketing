variable "features" {
  description = <<-EOT
    GuardDuty protection plans to enable for every account in the organization
    (and for the delegated admin itself), with their additional configurations.
    Check feature availability in the home region during W0.
  EOT
  type        = map(list(string))
  default = {
    S3_DATA_EVENTS         = []
    EKS_AUDIT_LOGS         = []
    EBS_MALWARE_PROTECTION = []
    RDS_LOGIN_EVENTS       = []
    LAMBDA_NETWORK_LOGS    = []
    RUNTIME_MONITORING     = ["ECS_FARGATE_AGENT_MANAGEMENT", "EC2_AGENT_MANAGEMENT", "EKS_ADDON_MANAGEMENT"]
  }

  validation {
    condition = alltrue([for f in keys(var.features) : contains([
      "S3_DATA_EVENTS", "EKS_AUDIT_LOGS", "EBS_MALWARE_PROTECTION", "RDS_LOGIN_EVENTS",
      "EKS_RUNTIME_MONITORING", "LAMBDA_NETWORK_LOGS", "RUNTIME_MONITORING",
    ], f)])
    error_message = "Unknown GuardDuty feature name."
  }
}
