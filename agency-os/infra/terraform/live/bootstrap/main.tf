locals {
  tags = merge(var.tags, {
    Project   = "agency-os"
    ManagedBy = "terraform"
    Stack     = "landing-zone/bootstrap"
  })
}

# Creates the encrypted, versioned, access-logged S3 bucket that holds the
# Terraform state of every other root. First run uses local state; see README
# "Bootstrap" for the one-time state migration.
module "state_backend" {
  source = "../../modules/state-backend"

  name_prefix                = var.name_prefix
  state_admin_principal_arns = var.state_admin_principal_arns
}
