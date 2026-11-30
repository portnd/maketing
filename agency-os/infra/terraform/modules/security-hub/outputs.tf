output "configuration_policy_id" {
  description = "ID of the organization-wide Security Hub configuration policy."
  value       = aws_securityhub_configuration_policy.this.id
}

output "enabled_standard_arns" {
  description = "Standards enabled by the configuration policy."
  value       = local.standard_arns
}
