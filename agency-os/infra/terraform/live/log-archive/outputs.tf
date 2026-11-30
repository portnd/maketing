output "cloudtrail_bucket_name" {
  description = "Input `cloudtrail_bucket_name` of live/management-logging."
  value       = module.cloudtrail_bucket.bucket_name
}

output "cloudtrail_kms_key_arn" {
  description = "Input `cloudtrail_kms_key_arn` of live/management-logging."
  value       = module.cloudtrail_key.key_arn
}

output "config_bucket_name" {
  description = "Input `config_bucket_name` of every other root."
  value       = module.config_bucket.bucket_name
}

output "config_kms_key_arn" {
  description = "Input `config_kms_key_arn` of every other root."
  value       = module.config_key.key_arn
}

output "access_log_bucket_name" {
  description = "S3 server access log bucket."
  value       = module.access_logs.bucket_name
}
