output "organization_id" {
  description = "Organization ID (o-...)."
  value       = aws_organizations_organization.this.id
}

output "organization_arn" {
  description = "Organization ARN."
  value       = aws_organizations_organization.this.arn
}

output "root_id" {
  description = "ID of the organization root (r-...)."
  value       = local.root_id
}

output "management_account_id" {
  description = "Management account ID."
  value       = aws_organizations_organization.this.master_account_id
}

output "ou_ids" {
  description = "OU IDs keyed by a stable name: security, infrastructure, workloads, workloads_dev, workloads_staging, workloads_prod, sandbox."
  value = {
    security          = aws_organizations_organizational_unit.security.id
    infrastructure    = aws_organizations_organizational_unit.infrastructure.id
    workloads         = aws_organizations_organizational_unit.workloads.id
    workloads_dev     = aws_organizations_organizational_unit.workloads_env["Dev"].id
    workloads_staging = aws_organizations_organizational_unit.workloads_env["Staging"].id
    workloads_prod    = aws_organizations_organizational_unit.workloads_env["Prod"].id
    sandbox           = aws_organizations_organizational_unit.sandbox.id
  }
}
