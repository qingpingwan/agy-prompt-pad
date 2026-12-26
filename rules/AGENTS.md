# Prompt 记事本 (AGY Prompt Pad)

When the user wants to open, browse, manage, tag, or copy saved prompts in the Prompt 记事本:

1. Call `open_prompt_pad` from the `agy-prompt-pad_promptpad` MCP server to open the interactive sidebar notebook UI.
2. When the user asks to save a prompt directly from chat, call `save_prompt` with a concise title, the exact prompt text, and relevant tags.
