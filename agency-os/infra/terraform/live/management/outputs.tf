output "organization_id" {
  description = "Input `organization_id` for live/log-archive and live/management-logging."
  value       = module.organization.organization_id
}

output "organization_root_id" {
  description = "Input `organization_root_id` for live/security."
  value       = module.organization.root_id
}

output "ou_ids" {
  description = "OU IDs."
  value       = module.organization.ou_ids
}

output "account_ids" {
  description = "Member account IDs keyed by account key (inputs `account_id` of the member roots)."
  value       = module.accounts.account_ids
}

output "scp_policy_ids" {
  description = "Service control policy IDs."
  value       = module.scp_guardrails.policy_ids
}

output "identity_center_permission_sets" {
  description = "Permission set ARNs."
  value       = module.identity_center.permission_set_arns
}

output "identity_center_mfa" {
  description = "Manual MFA setting reminder."
  value       = module.identity_center.mfa_enforcement_note
}
