<script setup lang="ts">
import { computed } from "vue";
import { NSelect } from "naive-ui";
import type { SelectProps } from "naive-ui";
import {
  WORD_COUNT_OPTIONS,
  DEFAULT_WORD_COUNT_RANGE,
} from "@/services/ai/unified.service";

const props = withDefaults(
  defineProps<{
    modelValue?: string;
    disabled?: boolean;
    /** 下拉框弹出位置 */
    placement?:
      | "top"
      | "bottom"
      | "top-start"
      | "bottom-start"
      | "top-end"
      | "bottom-end";
    /** 传递给 NSelect 的其他属性 */
    selectProps?: SelectProps;
    /** 覆盖选项列表（如短篇模式只显示短篇档位）；缺省用长篇全量档位 */
    options?: { label: string; value: string }[];
  }>(),
  {
    modelValue: DEFAULT_WORD_COUNT_RANGE,
    disabled: false,
    placement: "bottom-start",
    selectProps: () => ({}),
    options: () => WORD_COUNT_OPTIONS.map(({ label, value }) => ({ label, value })),
  },
);

const emit = defineEmits<{
  (e: "update:modelValue", value: string): void;
}>();

// 转换选项格式以适配 NSelect
const options = computed(() => props.options);

function handleUpdateValue(value: string) {
  emit("update:modelValue", value);
}
</script>

<template>
  <div class="w-[240px]">
    <NSelect
      :value="modelValue"
      :options="options"
      :disabled="disabled"
      :placement="placement"
      size="small"
      placeholder="选择字数范围"
      v-bind="selectProps"
      @update:value="handleUpdateValue"
    />
  </div>
</template>
