"""The model asked of each online service, in one place, and the shape of the request it accepts.

A model name can be stored in the settings, and follow the account from an older version. When a
service retires a model, that name fails: it is replaced here, at the moment of the call.
"""

from typing import Any, Dict

CURRENT: Dict[str, str] = {
    "deepseek": "deepseek-flash",
    "claude": "claude-haiku-5-5",
    "openai": "gpt-6-luna",
    "xai": "grok-4.20-0309-non-reasoning",
}

# Beginnings of the names no longer served, or about to stop.
RETIRED = {
    "deepseek": ("deepseek-chat", "deepseek-reasoner"),
    "claude": ("claude-2", "claude-3", "claude-instant"),
    "openai": ("gpt-3", "gpt-4", "chatgpt-4", "o1", "o3", "o4"),
    "xai": ("grok-beta", "grok-2", "grok-3"),
}


def cloud_model(provider: str, stored: Any = "") -> str:
    """The stored name when it still works, else the current model of this service."""
    name = str(stored or "").strip()
    if not name or name.lower().startswith(RETIRED.get(provider, ())):
        return CURRENT[provider]
    return name


def chat_payload(
    provider: str, model: str, system_prompt: str, user_prompt: str, temperature: float, max_tokens: int
) -> Dict[str, Any]:
    """
    A chat request answered at once, without the model's reasoning step: a dictation waits for it.
    OpenAI refuses max_tokens; Claude refuses temperature and takes the instructions apart.
    """
    if provider == "claude":
        body: Dict[str, Any] = {
            "model": model,
            "max_tokens": max_tokens,
            "system": system_prompt,
            "messages": [{"role": "user", "content": user_prompt}],
        }
        # The larger Claude models always think: they refuse this switch.
        if "haiku" in model:
            body["thinking"] = {"type": "disabled"}
        return body
    body = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }
    if provider == "openai":
        body["max_completion_tokens"] = max_tokens
        body["reasoning_effort"] = "none"
        return body
    body["temperature"] = temperature
    body["max_tokens"] = max_tokens
    if provider == "deepseek":
        body["thinking"] = {"type": "disabled"}
    return body
