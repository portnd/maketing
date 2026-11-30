output "account_ids" {
  description = "Account IDs keyed by account key."
  value       = { for k, a in aws_organizations_account.this : k => a.id }
}

output "access_role_arns" {
  description = "ARN of the cross-account access role in each account, keyed by account key."
  value       = { for k, a in aws_organizations_account.this : k => "arn:${data.aws_partition.current.partition}:iam::${a.id}:role/${var.access_role_name}" }
}
