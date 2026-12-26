{{/* Name of every object in the release, the Service included, which the gateway routes "/" to ("web"). */}}
{{- define "web.fullname" -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/* Pod selector labels. Selectors are immutable: never change these after the first install. */}}
{{- define "web.selectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{/* Common labels. */}}
{{- define "web.labels" -}}
{{ include "web.selectorLabels" . }}
app.kubernetes.io/version: {{ .Values.image.tag | trunc 63 | trimSuffix "-" | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}
{{- end -}}

{{/* Restricted container security context, shared by every container. */}}
{{- define "web.containerSecurityContext" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop: ["ALL"]
{{- end -}}

{{/* The image by tag, pinned to the digest when the pipeline passes one. */}}
{{- define "web.image" -}}
{{ .Values.image.repository }}:{{ .Values.image.tag }}{{ with .Values.image.digest }}@{{ . }}{{ end }}
{{- end -}}

{{/* One HTTP probe on the port "http"; the argument is an entry of .Values.probes. */}}
{{- define "web.probe" -}}
httpGet:
  path: {{ .path }}
  port: http
periodSeconds: {{ .periodSeconds }}
failureThreshold: {{ .failureThreshold }}
{{- end -}}

{{/* What a version has to do, asked at the address in the shell variable web: the health endpoint answers, config.json
names an issuer, the document is sent with Cache-Control: no-cache, so a deploy shows at once, and the script it names is
there, without which the page stays blank. */}}
{{- define "web.smokeTest" -}}
echo "health";      wget -q -T 5 -O - "$web{{ .Values.probes.readiness.path }}"
echo "config.json"; wget -q -T 5 -O - "$web/config.json" | grep -q '"issuer"'
echo "no-cache";    wget -q -T 5 -S -O /dev/null "$web/" 2>&1 | grep -qi 'cache-control: no-cache'
script=$(wget -q -T 5 -O - "$web/" | grep -o '/assets/[^"]*\.js' | head -n 1)
echo "script $script"; test -n "$script"; wget -q -T 5 -O /dev/null "$web$script"
{{- end -}}

{{/* Argo CD makes a canary object in this wave of the sync and removes it once the version is in. One that has failed stays
until the next sync, to be looked at. */}}
{{- define "web.canaryHook" -}}
argocd.argoproj.io/hook: Sync
argocd.argoproj.io/sync-wave: {{ . | quote }}
argocd.argoproj.io/hook-delete-policy: BeforeHookCreation,HookSucceeded
{{- end -}}
