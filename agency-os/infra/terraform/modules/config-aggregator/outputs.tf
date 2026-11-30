output "aggregator_arn" {
  description = "Organization Config aggregator ARN."
  value       = aws_config_configuration_aggregator.organization.arn
}
