output "detector_id" {
  description = "GuardDuty detector ID of the delegated administrator."
  value       = data.aws_guardduty_detector.this.id
}
