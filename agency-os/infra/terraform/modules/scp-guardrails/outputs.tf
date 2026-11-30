output "policy_ids" {
  description = "SCP IDs keyed by policy name (baseline, security-services, region-allowlist)."
  value       = { for k, p in aws_organizations_policy.this : k => p.id }
}
