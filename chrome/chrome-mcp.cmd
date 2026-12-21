@echo off
setlocal enabledelayedexpansion
rem Playwright MCP в режиме расширения: агент работает в обычном Chrome пользователя
rem с его логинами и сертификатами, в отдельной группе вкладок на каждую сессию.

if defined XDG_CONFIG_HOME (
  set "TOKEN_FILE=%XDG_CONFIG_HOME%\chrome-mcp\extension-token"
) else (
  set "TOKEN_FILE=%USERPROFILE%\.config\chrome-mcp\extension-token"
)

if not defined PLAYWRIGHT_MCP_EXTENSION_TOKEN (
  if exist "%TOKEN_FILE%" (
    set /p "RAW_TOKEN="<"%TOKEN_FILE%"
    set "RAW_TOKEN=!RAW_TOKEN:PLAYWRIGHT_MCP_EXTENSION_TOKEN=!"
    if "!RAW_TOKEN:~0,1!"=="=" set "RAW_TOKEN=!RAW_TOKEN:~1!"
    set "PLAYWRIGHT_MCP_EXTENSION_TOKEN=!RAW_TOKEN!"
  )
)

set "OUT_DIR=%TEMP%\chrome-mcp"
call npx.cmd -y @playwright/mcp@latest --extension --background --output-dir "%OUT_DIR%" %*
