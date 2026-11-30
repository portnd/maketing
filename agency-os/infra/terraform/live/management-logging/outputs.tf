output "org_trail_arn" {
  description = "Organization trail ARN."
  value       = module.org_cloudtrail.trail_arn
}

output "cloudtrail_log_group_name" {
  description = "CloudWatch Logs group of the organization trail."
  value       = module.org_cloudtrail.cloudwatch_log_group_name
}
