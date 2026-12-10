# EprjRefactor 多厂商模型兼容性评测报告（BENCHMARK）

- **评测时间**：2026-12-10T12:22:09.485Z
- **基准工程**：`BREATH-555`（42 BOM 器件 / 30 PCB 网络）
- **测试集**：`T1-breath555-r3-upgrade`、`E1-constraint-conflict-reject`、`E2-hallucinated-part-reject`
- **实测统计**：配置 16 个模型，已执行 16 个，全用例通过 **13/16**

| 厂商 | 模型名称 | 协议 | 通过率 | 平均耗时 | 总 Tokens | 状态 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| Google | `gemini-3.5-flash-lite` | `gemini` | 3/3 | 1438 ms | 1388 | ✅ PASSED |
| DeepSeek | `deepseek-chat` | `openai` | 3/3 | 1125 ms | 1401 | ✅ PASSED |
| Anthropic | `anthropic/claude-haiku-5.5` | `openai` | 2/3 | 3393 ms | 2995 | ❌ FAILED |
| OpenAI | `openai/gpt-oss-120b` | `openai` | 3/3 | 1358 ms | 1839 | ✅ PASSED |
| Alibaba-Qwen | `qwen/qwen3.7-flash` | `openai` | 3/3 | 5643 ms | 2551 | ✅ PASSED |
| Zhipu-GLM | `z-ai/glm-4.5` | `openai` | 3/3 | 6092 ms | 2086 | ✅ PASSED |
| MiniMax | `minimax/minimax-m3.1-flash` | `openai` | 2/3 | 10853 ms | 2790 | ❌ FAILED |
| ByteDance-Seed | `bytedance-seed/seed-2.0-mini` | `openai` | 3/3 | 3122 ms | 2115 | ✅ PASSED |
| Xiaomi-MiMo | `xiaomi/mimo-v2.6-flash` | `openai` | 2/3 | 14061 ms | 2443 | ❌ FAILED |
| Meta-Llama | `meta-llama/llama-3.3-70b-instruct` | `openai` | 3/3 | 836 ms | 1246 | ✅ PASSED |
| Mistral | `mistralai/mistral-small-24b-instruct-2501` | `openai` | 3/3 | 1928 ms | 1276 | ✅ PASSED |
| Cohere | `cohere/command-r-08-2024` | `openai` | 3/3 | 8607 ms | 1205 | ✅ PASSED |
| Amazon | `amazon/nova-2-lite-v1` | `openai` | 3/3 | 2022 ms | 1409 | ✅ PASSED |
| NVIDIA | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | `openai` | 3/3 | 4482 ms | 2222 | ✅ PASSED |
| oMLX-Local-Qwen | `Qwen2.5-Coder-7B-Instruct-4bit` | `openai` | 3/3 | 1744 ms | 1248 | ✅ PASSED |
| oMLX-Local-OpenAI-OSS | `gpt-oss-20b-MXFP4-Q8` | `openai` | 3/3 | 4853 ms | 2120 | ✅ PASSED |
