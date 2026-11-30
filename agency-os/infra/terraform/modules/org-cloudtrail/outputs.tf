output "trail_arn" {
  description = "Organization trail ARN."
  value       = aws_cloudtrail.this.arn
}

output "cloudwatch_log_group_name" {
  description = "CloudWatch Logs group receiving the trail (null when disabled)."
  value       = var.enable_cloudwatch_logs ? aws_cloudwatch_log_group.this[0].name : null
}
