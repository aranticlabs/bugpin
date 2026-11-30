variable "REGISTRY" {
  default = "registry.arantic.cloud/bugpin"
}
variable "IMAGE_TAGS" {
  default = "[\"latest\"]"
}
variable "IMAGE_LABELS" {
  default = "{}"
}
variable "APP_VERSION" {
  default = ""
}

group "default" {
  targets = ["core", "console", "portal", "production"]
}

target "_common" {
  context = "."
  dockerfile = "Dockerfile"
  platforms = ["linux/amd64"]
  args = { APP_VERSION = APP_VERSION }
  labels = jsondecode(IMAGE_LABELS)
}

target "core" {
  inherits = ["_common"]
  target = "core"
  cache-from = ["type=gha,scope=bugpin-core"]
  cache-to = ["type=gha,scope=bugpin-core,mode=max"]
  tags = [for tag in jsondecode(IMAGE_TAGS) : "${REGISTRY}/bugpin-core:${tag}"]
}

target "console" {
  inherits = ["_common"]
  target = "console"
  cache-from = ["type=gha,scope=bugpin-console"]
  cache-to = ["type=gha,scope=bugpin-console,mode=max"]
  tags = [for tag in jsondecode(IMAGE_TAGS) : "${REGISTRY}/bugpin-console:${tag}"]
}

target "portal" {
  inherits = ["_common"]
  target = "portal"
  cache-from = ["type=gha,scope=bugpin-portal"]
  cache-to = ["type=gha,scope=bugpin-portal,mode=max"]
  tags = [for tag in jsondecode(IMAGE_TAGS) : "${REGISTRY}/bugpin-portal:${tag}"]
}

target "production" {
  inherits = ["_common"]
  target = "production"
  cache-from = ["type=gha,scope=bugpin-production"]
  cache-to = ["type=gha,scope=bugpin-production,mode=max"]
  tags = [for tag in jsondecode(IMAGE_TAGS) : "${REGISTRY}/bugpin:${tag}"]
}
