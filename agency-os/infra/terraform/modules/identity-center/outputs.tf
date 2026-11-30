output "permission_set_arns" {
  description = "Permission set ARNs keyed by name."
  value       = { for k, ps in aws_ssoadmin_permission_set.this : k => ps.arn }
}

output "group_ids" {
  description = "Identity Store group IDs keyed by group key."
  value       = { for k, g in aws_identitystore_group.this : k => g.group_id }
}

output "mfa_enforcement_note" {
  description = "Reminder: MFA enforcement is an Identity Center console setting, not managed by Terraform."
  value       = "Identity Center -> Settings -> Authentication -> Multi-factor authentication: 'Every time they sign in' + 'Require them to register an MFA device at sign in'. No public API; verify manually and record in the W0 checklist."
}
