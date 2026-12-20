# Provisions the observability stack and the application on an existing
# Kubernetes cluster (k3d/kind/minikube locally, or GKE/EKS/AKS).
#
#   terraform init
#   terraform apply -var kube_context=k3d-autopilot
#
# Prometheus + Grafana come from the kube-prometheus-stack Helm chart and
# scrape the shop pods through their prometheus.io annotations.

terraform {
  required_version = ">= 1.5"
  required_providers {
    kubernetes = { source = "hashicorp/kubernetes", version = "~> 2.35" }
    helm       = { source = "hashicorp/helm", version = "~> 2.17" }
    null       = { source = "hashicorp/null", version = "~> 3.2" }
  }
}

variable "kube_context" {
  description = "kubectl context to deploy into"
  type        = string
  default     = "k3d-autopilot"
}

variable "kubeconfig_path" {
  type    = string
  default = "~/.kube/config"
}

variable "install_monitoring" {
  description = "Install Prometheus + Grafana (kube-prometheus-stack)"
  type        = bool
  default     = true
}

variable "llm_env" {
  description = "Optional LLM settings for the agent, e.g. { AGENT = \"llm\", LLM_PROVIDER = \"watsonx\", WATSONX_API_KEY = \"...\", WATSONX_PROJECT_ID = \"...\" }"
  type        = map(string)
  default     = {}
  sensitive   = true
}

provider "kubernetes" {
  config_path    = pathexpand(var.kubeconfig_path)
  config_context = var.kube_context
}

provider "helm" {
  kubernetes {
    config_path    = pathexpand(var.kubeconfig_path)
    config_context = var.kube_context
  }
}

resource "kubernetes_namespace" "monitoring" {
  count = var.install_monitoring ? 1 : 0
  metadata { name = "monitoring" }
}

resource "helm_release" "kube_prometheus_stack" {
  count      = var.install_monitoring ? 1 : 0
  name       = "monitoring"
  namespace  = kubernetes_namespace.monitoring[0].metadata[0].name
  repository = "https://prometheus-community.github.io/helm-charts"
  chart      = "kube-prometheus-stack"
  version    = "66.3.1"
  timeout    = 900

  values = [yamlencode({
    alertmanager = { enabled = false }
    grafana      = { adminPassword = "autopilot", service = { type = "ClusterIP" } }
    prometheus = {
      prometheusSpec = {
        # Scrape any pod annotated with prometheus.io/scrape=true (the shop services).
        additionalScrapeConfigs = [{
          job_name = "annotated-pods"
          kubernetes_sd_configs = [{ role = "pod" }]
          relabel_configs = [
            { source_labels = ["__meta_kubernetes_pod_annotation_prometheus_io_scrape"], action = "keep", regex = "true" },
            { source_labels = ["__address__", "__meta_kubernetes_pod_annotation_prometheus_io_port"], action = "replace", regex = "([^:]+)(?::\\d+)?;(\\d+)", replacement = "$1:$2", target_label = "__address__" },
            { source_labels = ["__meta_kubernetes_pod_label_app"], target_label = "service" },
          ]
        }]
      }
    }
  })]
}

# Application manifests (kustomize). Applied with kubectl so the same files work without Terraform.
resource "null_resource" "app" {
  triggers = {
    manifests = sha1(join("", [for f in fileset("${path.module}/../k8s", "*.yaml") : filesha1("${path.module}/../k8s/${f}")]))
  }
  provisioner "local-exec" {
    command = "kubectl --context ${var.kube_context} apply -k ${path.module}/../k8s"
  }
}

resource "kubernetes_secret" "llm_credentials" {
  count = length(var.llm_env) > 0 ? 1 : 0
  metadata {
    name      = "llm-credentials"
    namespace = "autopilot"
  }
  data       = var.llm_env
  depends_on = [null_resource.app]
}

output "next_steps" {
  value = <<-EOT
    kubectl -n autopilot port-forward svc/agent 4200:4200
    kubectl -n monitoring port-forward svc/monitoring-grafana 3001:80   # admin / autopilot
  EOT
}
