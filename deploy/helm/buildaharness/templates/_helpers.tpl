{{/*
buildaharness Helm chart — shared template helpers
*/}}

{{/*
Expand the name of the chart.
*/}}
{{- define "buildaharness.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
*/}}
{{- define "buildaharness.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Chart label.
*/}}
{{- define "buildaharness.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels applied to every resource.
*/}}
{{- define "buildaharness.labels" -}}
helm.sh/chart: {{ include "buildaharness.chart" . }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- if .Values.global.commonLabels }}
{{ toYaml .Values.global.commonLabels }}
{{- end }}
{{- end }}

{{/*
Selector labels for a named component.
Usage: {{ include "buildaharness.selectorLabels" (dict "root" . "component" "adapter") }}
*/}}
{{- define "buildaharness.selectorLabels" -}}
app.kubernetes.io/name: {{ include "buildaharness.name" .root }}
app.kubernetes.io/component: {{ .component }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
{{- end }}

{{/*
Image tag — falls back to Chart.AppVersion when .tag is empty.
Usage: {{ include "buildaharness.imageTag" (dict "image" .Values.adapter.image "chart" .Chart) }}
*/}}
{{- define "buildaharness.imageTag" -}}
{{- default .chart.AppVersion .image.tag }}
{{- end }}

{{/*
Name of the shared secrets Secret.
When secrets.existingSecret is set we use that; otherwise we use the chart-managed secret.
*/}}
{{- define "buildaharness.secretName" -}}
{{- if .Values.secrets.existingSecret }}
{{- .Values.secrets.existingSecret }}
{{- else }}
{{- printf "%s-secrets" (include "buildaharness.fullname" .) }}
{{- end }}
{{- end }}

{{/*
ServiceAccount name.
*/}}
{{- define "buildaharness.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "buildaharness.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
Postgres host — returns the in-cluster service name when postgres.enabled=true,
otherwise externalPostgres.host.
*/}}
{{- define "buildaharness.postgresHost" -}}
{{- if .Values.postgres.enabled }}
{{- printf "%s-postgres" .Release.Name }}
{{- else }}
{{- .Values.externalPostgres.host }}
{{- end }}
{{- end }}

{{/*
Postgres port.
*/}}
{{- define "buildaharness.postgresPort" -}}
{{- if .Values.postgres.enabled }}5432
{{- else }}{{ .Values.externalPostgres.port }}
{{- end }}
{{- end }}

{{/*
Redis host — returns the in-cluster service name when redis.enabled=true.
*/}}
{{- define "buildaharness.redisHost" -}}
{{- if .Values.redis.enabled }}
{{- printf "%s-redis-master" .Release.Name }}
{{- else }}
{{- .Values.externalRedis.host }}
{{- end }}
{{- end }}

{{/*
Redis database index.
*/}}
{{- define "buildaharness.redisDb" -}}
{{- if .Values.redis.enabled }}1
{{- else }}{{ .Values.externalRedis.database }}
{{- end }}
{{- end }}

{{/*
ClickHouse host — always in-cluster (no external option yet).
*/}}
{{- define "buildaharness.clickhouseHost" -}}
{{- printf "%s-clickhouse" (include "buildaharness.fullname" .) }}
{{- end }}

{{/*
Langfuse internal service URL (used by the adapter for traces).
*/}}
{{- define "buildaharness.langfuseInternalUrl" -}}
{{- printf "http://%s-langfuse:3000" (include "buildaharness.fullname" .) }}
{{- end }}

{{/*
LiteLLM internal service URL (used by the adapter for LLM calls).
*/}}
{{- define "buildaharness.litellmInternalUrl" -}}
{{- printf "http://%s-litellm:4000" (include "buildaharness.fullname" .) }}
{{- end }}

{{/*
Mastra runner internal service URL.
*/}}
{{- define "buildaharness.mastraRunnerUrl" -}}
{{- printf "http://%s-mastra-runner:8001" (include "buildaharness.fullname" .) }}
{{- end }}

{{/*
Common imagePullSecrets block.
*/}}
{{- define "buildaharness.imagePullSecrets" -}}
{{- if .Values.global.imagePullSecrets }}
imagePullSecrets:
{{- range .Values.global.imagePullSecrets }}
  - name: {{ . }}
{{- end }}
{{- end }}
{{- end }}
