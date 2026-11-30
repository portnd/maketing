output "access_analyzer_arn" {
  description = "Account-level IAM Access Analyzer."
  value       = module.account_baseline.access_analyzer_arn
}

output "budget_name" {
  description = "Monthly budget."
  value       = module.account_baseline.budget_name
}
