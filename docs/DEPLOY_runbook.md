# 部署 Runbook（botim-ai · Azure 服务器）

> **触发**：用户说"部署"/"上线"/"发布"/"deploy"/"重发"——读这份文档，按 §1–§6 顺序执行。
>
> **写入时间**：2026-04-28，首次成功部署 GRAS 模块后总结。
>
> **覆盖范围**：从 Windows 开发机，把本地改动推到 Azure 上的 botim-ai 主机，不走 Jenkins、不走 git push，直接 tar 流 + docker compose 重建。

---

## 0. 不要做的事（先看这个）

- ❌ **不要** `git push`（除非用户说"push"那个字面词）。本 runbook 不涉及 push。
- ❌ **不要** 把 `.claude/` 传上服务器——它是本机 Claude 配置，含密钥风险。
- ❌ **不要** 默认带上 `nginx/nginx.conf`——服务器和本机都常有未提交的本地改动，scope 不清就别动。
- ❌ **不要** 带上 `*.env`、`__pycache__`、`node_modules`、`web/.next/`——secrets 或构建产物。
- ❌ **不要** 看到服务器 `git status` 一堆 `M` 就慌——见 §3 注释：那是 CRLF 噪音。
- ❌ **不要** 重启 `voice` 或 `nginx` 容器，除非那个 scope 真的改了。
- ❌ **不要** 改 `api/Dockerfile` 里 `--workers 4` 这种基础设施参数，除非用户明确点头。

---

## 1. 连接信息

```
SSH alias:  azure-server   （已在 ~/.ssh/config 中配好）
HostName:   20.153.153.28
User:       ai
IdentityFile: C:\Users\10448\Desktop\azure-key-fortest.pem
项目根路径:  /var/www/botim-ai/
对外端口:    9000（nginx → 80）—— 注意不是 80
```

健康连通自检：

```bash
ssh -o BatchMode=yes azure-server "echo CONNECTED && hostname"
```

输出 `CONNECTED` + `botim-ai` 才算通。如果"Permission denied (publickey)"，先确认 `C:\Users\10448\Desktop\azure-key-fortest.pem` 还在。

---

## 2. 服务器拓扑（已知）

| 容器                     | 服务                          | 端口                | 备注                                     |
| ------------------------ | ----------------------------- | ------------------- | ---------------------------------------- |
| `estidama_api`           | FastAPI + LangGraph           | 5000                | gunicorn 4 worker（多 worker 注意见 §7） |
| `estidama_web`           | Next.js 15                    | 3001                | `BACKEND_URL=http://api:5000` ✓          |
| `estidama_voice`         | LiveKit voice agent           | —                   | 没暴露端口                               |
| `nginx`                  | 反代                          | **9000** → 80       | `/agent/` → api，其他 → web              |
| `redis`                  | 旁挂（不属于 docker-compose） | 63790               | 可作为 GRAS 状态后端                     |
| `botim-manager-postgres` | 旁挂                          | 5432                | 可作为 GRAS Postgres 后端                |
| `livekit-server`         | 旁挂                          | 7880-7881, UDP 7882 | voice 用                                 |

`docker compose` 文件只管前 4 个，旁挂三个是 host 上独立栈。

---

## 3. 部署前勘探（读，**不写**）

每次部署的第一步——下面这一坨命令必须先跑，看清楚再动手：

```bash
ssh azure-server "cd /var/www/botim-ai && \
  echo '=== git ===' && git log --oneline -1 && git status --short --branch | head -5 && \
  echo '=== compose ===' && docker compose ps && \
  echo '=== web/.env keys ===' && grep -oE '^[A-Z_]+' web/.env | sort -u && \
  echo '=== BACKEND_URL ===' && grep '^BACKEND_URL' web/.env || echo 'NOT SET (will break /api/gras/* and /api/sessions/*)'"
```

**期望看到**：

- HEAD 跟本地一致（或本地更新）
- 4 个容器全部 `Up`
- `BACKEND_URL=http://api:5000` 必须存在

**关于 `git status` 一堆 `M`**：
服务器上 ~150 个文件显示 `M` 是 **CRLF 噪音**（之前某次"丢文件"从 Windows 拷贝时全文件被 `\r` 化）。验证方法：

```bash
ssh azure-server "cd /var/www/botim-ai && head -3 api/app.py | od -c | head -3"
# 看到行尾 \r\n 就是 CRLF。Python/Node 都吃，不影响运行。
```

**不要**试图 `git checkout .` 或 `git stash` 去清理它——会把整个工作树砍回历史版本，可能比当前线上还旧。**直接覆盖即可**。

---

## 4. 准备 tar payload

### 4.1 列出本地改动

```bash
cd /c/code/botim-ai && git status --short
```

按 scope 分组（参考 §6 表）。

### 4.2 三类必排除

```
--exclude='__pycache__'
--exclude='node_modules'
--exclude='.next'
```

`tar` 默认会跟着符号链接——目前没有，但记住这个雷。

### 4.3 默认**不要**带的

| 文件                                 | 为什么                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `.claude/`                           | 本机 Claude 配置                                                       |
| `*.env`                              | secrets，服务器有自己的 .env                                           |
| `*.env.example`                      | 一般也跟着 git，但避免覆盖运维微调                                     |
| `CLAUDE.md` / `WORKFLOW.md`          | 进程文档，不影响运行                                                   |
| `docker-compose.yml`                 | 服务器上的 compose 文件可能跟本地不一致（§3 已观察）；改这个要单独确认 |
| `Dockerfile`（任何子目录的）         | 改这个 = 改基础设施，必须用户 explicit 点头                            |
| `nginx/nginx.conf`                   | 同上，路由层，必须 scope 确认                                          |
| `Jenkinsfile`、`.github/workflows/*` | 构建/CI 配置，本仓库的部署不走它，但改了别人会受影响                   |

### 4.4 一般**要**带的（GRAS 风格的功能新增）

新文件 + 修改文件，按 git status 分类：

- `api/<module_or_routes>/...`
- `web/lib/...`
- `web/components/...`（不含 Layout 大改时）
- `web/pages/...`
- 修改的少量已有文件（如 `api/app.py`、`web/components/Layout/Navbar.tsx`）

**修改 docs/ 一般也带，无副作用**。

---

## 5. 部署执行

### 5.1 tar 流式上传（保留 LF / 不污染权限）

```bash
cd /c/code/botim-ai && tar czf - \
  --exclude='__pycache__' \
  --exclude='node_modules' \
  --exclude='.next' \
  <file1> <dir1> <file2> ... \
  | ssh azure-server "cd /var/www/botim-ai && tar xzf - --no-same-owner -v" 2>&1 | tail -40
```

`--no-same-owner` 防止 tar 试着保留 Windows 的 UID/GID，让服务器上文件归 `ai:ai`。

### 5.2 落地后立刻 sanity check

```bash
ssh azure-server "cd /var/www/botim-ai && \
  ls -la api/<新模块>/ web/lib/<新文件> 2>&1 | head -20 && \
  for f in api/<动过的.py> web/<动过的.tsx>; do \
    if file \"\$f\" | grep -q CRLF; then echo \"CRLF: \$f\"; else echo \"LF:   \$f\"; fi; \
  done"
```

CRLF 不阻塞——见 §3。

### 5.3 重建动过的镜像

**只 build 你 scope 里改过的服务**。规则：

- 改了 `api/**` → `api`
- 改了 `web/**` → `web`
- 改了 `voice/**` → `voice`
- 改了 `nginx/**` → `nginx`

```bash
ssh azure-server "cd /var/www/botim-ai && docker compose build <services...> 2>&1" 2>&1 | tail -30
```

**期望**：构建 `Built` 收尾，无 ERROR，web 构建末尾会列出 Next.js 路由表——确认你新加的页面在里面。

### 5.4 滚动重启

```bash
ssh azure-server "cd /var/www/botim-ai && docker compose up -d <services...>"
```

**注意**：`api` 容器一旦 recreate，**LangGraph 内存 checkpointer 会清零**（`POSTGRES_URI` 当前未设）。也就是说**所有进行中的 chat thread 会断**。如果不确定当下是不是低峰期，**部署前问用户**。

---

## 6. 验证（三层都要）

```bash
ssh azure-server "sleep 5 && cd /var/www/botim-ai && \
  echo '=== ps ===' && docker compose ps && \
  echo '=== api direct (5000) ===' && curl -s --max-time 5 http://localhost:5000/<新endpoint> && echo && \
  echo '=== web proxy (3001) ===' && curl -s --max-time 5 http://localhost:3001/api/<新endpoint> && echo && \
  echo '=== nginx (9000) ===' && curl -s --max-time 5 http://localhost:9000/api/<新endpoint> && echo && \
  echo '=== logs (last 30) ===' && docker compose logs --tail 30 <service>"
```

三层都返回预期 JSON 才算通。任何一层 502/404/timeout：

- 5000 通、3001 不通 → 检查 `web/.env` 里 `BACKEND_URL`
- 5000 通、9000 不通 → 检查 `nginx/nginx.conf`，看路径是否被路由到 web
- 5000 不通 → 看 `docker compose logs api` 里 stack trace

**最后给用户的 URL**（外部访问）：

```
http://20.153.153.28:9000/<page-path>
```

---

## 7. 已知陷阱（每次部署都要心里有数）

### 7.1 多 worker 内存数据不一致（GRAS-class 模块通病）

`api/Dockerfile` 写死 `--workers 4`。任何使用进程内字典的功能（GRAS、in-memory cache、in-memory rate-limiter）在多 worker 下会**每个 worker 各自一份**，请求随机命中导致：

- 计数跳动（A worker 81 / B worker 88）
- 状态变更不跨 worker（标 Reviewed → 下一次刷新看到还是 Pending）

**临时修法**：改 Dockerfile `--workers 1`，但**会拉低整体后端吞吐**——必须用户点头。
**正路修法**：把状态后端搬到 Redis（`63790`）或 Postgres（`5432`）。

### 7.2 CRLF 不影响运行但触发 git diff 噪音

服务器上 git status 出现海量 `M` 是 CRLF。Python/Node 都不在乎。**不要去清理**，`tar xzf` 会直接覆盖你新文件（LF），覆盖到的文件 git status 里会减少一个 `M`。

### 7.3 `docker compose ps` 提示 `version` obsolete

警告无害，是 `docker-compose.yml` 第一行 `version: '3.8'` 触发——新版 compose 不需要这一行。**不要**顺手删掉那行——它是有用户改动的待 commit 文件，scope 外。

### 7.4 nginx 对外是 9000 不是 80

经常用 80 验证会得到 connection refused。

---

## 8. 回滚

### 8.1 镜像层（最快）

`docker compose build` 之后旧镜像会变成 untagged 但还在。

```bash
ssh azure-server "docker images estidama-api --format '{{.ID}} {{.CreatedAt}}'"
# 取倒数第二个 ID，重 tag：
ssh azure-server "docker tag <OLD_ID> estidama-api:latest && cd /var/www/botim-ai && docker compose up -d api"
```

`web` 同理。

### 8.2 文件层

```bash
# 删掉本次新增的 GRAS 风格目录：
ssh azure-server "cd /var/www/botim-ai && rm -rf api/gras web/components/gras web/pages/api/gras web/pages/rules web/pages/alerts"
# 还原修改的几个文件——本地拿原版 tar 上去：
cd /c/code/botim-ai && git show HEAD:api/app.py | ssh azure-server "cat > /var/www/botim-ai/api/app.py"
# 重 build + 重 up
```

### 8.3 全栈级回滚

不轻易做：

```bash
ssh azure-server "cd /var/www/botim-ai && docker compose down && \
  git stash && git pull && docker compose up -d --build"
```

`git stash` 会吞掉 §3 那 158 个 CRLF M，**不可逆地清掉服务器历史拷贝过去的所有差异**。除非确认那些是噪音，否则不动。

---

## 9. 一行流（部署熟手快通道）

> 警告：这条是给已经走过一遍 §1–§6 的人用的。第一次走必须按 §1–§6 的顺序逐步操作。

```bash
# 在 /c/code/botim-ai 下
SCOPE_FILES="api/gras api/routes/gras.py api/app.py web/lib/gras.ts web/components/gras web/pages/api/gras web/pages/rules web/pages/alerts web/components/Layout/Navbar.tsx web/components/Layout/nav-items.ts docs"
SERVICES="api web"

tar czf - --exclude='__pycache__' --exclude='node_modules' --exclude='.next' $SCOPE_FILES | \
  ssh azure-server "cd /var/www/botim-ai && tar xzf - --no-same-owner" && \
ssh azure-server "cd /var/www/botim-ai && docker compose build $SERVICES && docker compose up -d $SERVICES" && \
sleep 6 && \
ssh azure-server "curl -s http://localhost:9000/api/gras/stats"
```

**$SCOPE_FILES 必须每次按改动重写**。

---

## 10. 给未来 Claude 的提示

- 用户说"部署"/"上线"/"重发"等词时，**先读这份文档第 0–3 节**，再执行 §4 之后的步骤。
- 部署前必问的两题（参考 §5.4 / §4.4）：
  1. **api 容器现在能不能重启**？（chat 会断）
  2. **要不要带上 `docs/`、`nginx/nginx.conf`、`Dockerfile` 这种 scope 外的文件**？
- 验证一定要走 §6 的**三层**，缺一层都可能漏 bug。
- 多 worker 状态不一致这个雷只有在用户改了"内存有状态"的功能时才会触发——发现就指出，不要装作没看见。
- 用户没说 "push" 之前**永远不要 git push**。本 runbook 流程**不依赖 git push**。
