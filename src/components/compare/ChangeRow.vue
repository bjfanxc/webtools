<script setup lang="ts">
import {
  CHANGE_TYPE_LABELS,
  RELATION_CONFIDENCE_LABELS,
  VERIFICATION_STATUS_LABELS,
} from '@/types/region-change';
import {
  LEVEL_LABELS,
  EVIDENCE_KIND_LABELS,
  TYPE_TAG,
  refText,
  type ChangeView,
} from '@/utils/change-view';

defineProps<{
  view: ChangeView;
  expanded: boolean;
}>();

defineEmits<{
  (e: 'toggle'): void;
}>();
</script>

<template>
  <div class="change-row" :class="{ open: expanded }">
    <div class="cr-main" @click="$emit('toggle')">
      <el-tag size="small" :type="TYPE_TAG[view.change.changeType]" effect="light">
        {{ CHANGE_TYPE_LABELS[view.change.changeType] }}
      </el-tag>
      <span class="cr-names">
        <template v-if="view.change.changeType === 'created'">{{ view.newName }}</template>
        <template v-else-if="view.change.changeType === 'revoked'"><s>{{ view.oldName }}</s></template>
        <template v-else>
          <span class="cr-old">{{ view.oldName }}</span>
          <span class="cr-arrow">→</span>
          <span class="cr-new">{{ view.newName }}</span>
        </template>
      </span>
      <span class="cr-codes mono">
        <template v-if="view.oldCode !== '—' && view.newCode !== '—' && view.oldCode !== view.newCode">{{ view.oldCode }} → {{ view.newCode }}</template>
        <template v-else>{{ view.newCode !== '—' ? view.newCode : view.oldCode }}</template>
      </span>
      <span class="cr-meta">
        <el-tag size="small" effect="plain">{{ LEVEL_LABELS[view.level] }}</el-tag>
        <span class="cr-province">{{ view.province }}</span>
      </span>
      <span class="cr-flags">
        <el-tag size="small" :type="view.change.relationConfidence === 'confirmed' ? 'success' : view.change.relationConfidence === 'probable' ? 'warning' : 'danger'" effect="plain">
          {{ view.change.relationConfidence }}
        </el-tag>
        <el-tag size="small" :type="view.change.verificationStatus === 'verified' ? 'success' : view.change.verificationStatus === 'pending' ? 'warning' : 'info'" effect="plain">
          {{ VERIFICATION_STATUS_LABELS[view.change.verificationStatus] }}
        </el-tag>
      </span>
    </div>
    <div v-if="expanded" class="cr-detail">
      <div class="crd-ids mono">
        <span>旧记录 {{ refText(view.change.oldRecordId) }}</span>
        <span>新记录 {{ refText(view.change.newRecordId) }}</span>
        <span>变更 id {{ view.change.id }}</span>
      </div>
      <div class="crd-confidence">{{ RELATION_CONFIDENCE_LABELS[view.change.relationConfidence] }}</div>
      <div v-for="(e, i) in view.change.evidence" :key="i" class="crd-evidence">
        <el-tag size="small" effect="plain">{{ EVIDENCE_KIND_LABELS[e.kind] }}</el-tag>
        <span v-if="e.title" class="crd-title">{{ e.title }}</span>
        <span v-if="e.documentNumber" class="mono">{{ e.documentNumber }}</span>
        <span v-if="e.date" class="muted">{{ e.date }}</span>
        <a v-if="e.url" :href="e.url" target="_blank" rel="noopener noreferrer">来源链接</a>
        <p v-if="e.note" class="crd-note">{{ e.note }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.change-row {
  border-top: 1px solid var(--border);

  &:first-child {
    border-top: none;
  }

  &.open {
    background: var(--surface-subtle);
  }
}

.cr-main {
  display: grid;
  grid-template-columns: 130px minmax(180px, 1.4fr) minmax(150px, 1fr) minmax(120px, 0.8fr) 170px;
  gap: 12px;
  align-items: center;
  padding: 10px 16px;
  cursor: pointer;
  font-size: 12.5px;
  color: var(--text-body);

  &:hover {
    background: var(--hover-bg);
  }
}

.cr-names {
  font-weight: 600;
  color: var(--text-title);

  s {
    color: var(--text-muted);
  }
}

.cr-old {
  color: var(--text-muted);
  font-weight: 500;
}

.cr-arrow {
  margin: 0 6px;
  color: var(--text-faint);
}

.cr-codes {
  color: var(--text-muted);
  word-break: break-all;
}

.cr-meta {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cr-province {
  font-size: 12px;
  color: var(--text-body);
}

.cr-flags {
  display: flex;
  gap: 6px;
  justify-content: flex-end;
}

.cr-detail {
  padding: 4px 16px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.crd-ids {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 18px;
  font-size: 11px;
  color: var(--text-muted);
  word-break: break-all;
}

.crd-confidence {
  font-size: 11.5px;
  color: var(--text-body);
}

.crd-evidence {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 8px 10px;
  background: var(--card-bg);

  a {
    color: var(--brand);
  }
}

.crd-title {
  font-weight: 600;
  color: var(--text-title);
}

.crd-note {
  flex-basis: 100%;
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--text-muted);
  line-height: 1.6;
}

.muted {
  color: var(--text-muted);
}

.mono {
  font-family: 'SF Mono', ui-monospace, Consolas, monospace;
  font-size: 11.5px;
}

@media (max-width: 1200px) {
  .cr-main {
    grid-template-columns: 120px minmax(160px, 1.4fr) minmax(130px, 1fr) 150px;
  }
  .cr-meta {
    display: none;
  }
}

@media (max-width: 860px) {
  .cr-main {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 12px;
  }
  .cr-flags {
    width: 100%;
    justify-content: flex-start;
  }
}
</style>
