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

{{/* The Pod spec of the smoke test. Takes "root" and "service", the name of the Service it asks. */}}
{{- define "web.smokeTestPod" -}}
restartPolicy: Never
automountServiceAccountToken: false
securityContext:
  runAsNonRoot: true
  runAsUser: 65534
  runAsGroup: 65534
  seccompProfile:
    type: RuntimeDefault
containers:
  - name: smoke-test
    image: {{ .root.Values.smokeTest.image }}
    command:
      - sh
      - -ec
      - |
        web="http://{{ .service }}:{{ .root.Values.service.port }}"
        # The network rules of a new Pod hold a moment after it starts: its first connection may be refused.
        for attempt in 1 2 3 4 5; do
          if wget -q -T 5 -O /dev/null "$web{{ .root.Values.probes.readiness.path }}"; then break; fi
          sleep 2
        done
        echo "health";      wget -q -T 5 -O - "$web{{ .root.Values.probes.readiness.path }}"
        echo "config.json"; wget -q -T 5 -O - "$web/config.json" | grep -q '"issuer"'
        echo "no-cache";    wget -q -T 5 -S -O /dev/null "$web/" 2>&1 | grep -qi 'cache-control: no-cache'
        echo "all passed"
    resources:
      requests:
        cpu: 10m
        memory: 16Mi
      limits:
        memory: 32Mi
    securityContext:
      {{- include "web.containerSecurityContext" .root | nindent 6 }}
{{- end -}}
