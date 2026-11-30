output "guardduty_detector_id" {
  description = "GuardDuty detector of the delegated administrator."
  value       = module.guardduty.detector_id
}

output "securityhub_configuration_policy_id" {
  description = "Organization-wide Security Hub configuration policy."
  value       = module.security_hub.configuration_policy_id
}

output "config_aggregator_arn" {
  description = "Organization AWS Config aggregator."
  value       = module.config_aggregator.aggregator_arn
}

output "organization_access_analyzer_arn" {
  description = "Organization-wide IAM Access Analyzer."
  value       = module.account_baseline.access_analyzer_arn
}
