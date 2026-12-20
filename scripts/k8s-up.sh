#!/usr/bin/env bash
# Local Kubernetes in one command: k3d cluster + image + Terraform (monitoring + app).
# Requires: docker, k3d, kubectl, terraform.
set -euo pipefail
cd "$(dirname "$0")/.."

CLUSTER=${CLUSTER:-autopilot}
if ! k3d cluster list | grep -q "^${CLUSTER} "; then
  k3d cluster create "$CLUSTER" --agents 1 --wait
fi
docker build -t incident-autopilot:latest .
k3d image import incident-autopilot:latest -c "$CLUSTER"

cd deploy/terraform
terraform init -input=false
terraform apply -input=false -auto-approve -var "kube_context=k3d-${CLUSTER}" "$@"
terraform output -raw next_steps
