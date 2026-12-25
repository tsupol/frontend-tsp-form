droplet_ip := "103.208.24.76"
droplet_user := "nnfsup"
image_name := "nnf-ui"
container_name := "nnf-ui"
remote_dir := "/home/nnfsup/nnf-ui"
dist_dir := "/home/nnfsup/nnf-ui-dist"
releases_dir := "/home/nnfsup/nnf-ui-releases"
conf_dir := "/home/nnfsup/nnf-ui-conf"
container_port := "80"
host_rule := "nnfui.czynet.dev"
site_url := "https://" + host_rule
head := `git rev-parse --short HEAD`

# ── Static deploy (default) ─────────────────────────────────────────────────
# Build here, send dist/ to a staging dir on the server, put the new files beside
# the old ones, switch the html last. The site is never down, and tabs opened
# before the deploy keep their files for 14 days. Stops when anything outside
# .claude/ is not committed. A persistent nginx:alpine mounts {{dist_dir}}, so
# there is no image and no restart. Details: .claude/server-and-deploy.md
deploy: _check build _check-after _ship

# The html of the release before this one (still on the server for 14 days).
rollback:
    @sh scripts/deploy.sh rollback {{droplet_user}}@{{droplet_ip}} {{dist_dir}} {{releases_dir}} "{{site_url}}"

_check:
    @sh scripts/deploy.sh check {{head}}

_check-after:
    @sh scripts/deploy.sh check {{head}}

_ship:
    @sh scripts/deploy.sh ship {{droplet_user}}@{{droplet_ip}} {{dist_dir}} {{releases_dir}} "{{site_url}}"

# PATH: started from PowerShell, npm would otherwise pick WSL's bash and fail.
build:
    PATH="/usr/bin:/mingw64/bin:$PATH" npm run build

# ── One-time / recovery: (re)create the persistent nginx container ──────────
# Serves {{dist_dir}} with {{conf_dir}}/default.conf, wired to Traefik. Run after
# editing nginx.conf (push it first: scp nginx.conf …:{{conf_dir}}/default.conf).
serve:
    scp nginx.conf {{droplet_user}}@{{droplet_ip}}:{{conf_dir}}/default.conf
    ssh {{droplet_user}}@{{droplet_ip}} " \
        mkdir -p {{dist_dir}} {{conf_dir}} && \
        docker stop {{container_name}} 2>/dev/null; \
        docker rm {{container_name}} 2>/dev/null; \
        docker run -d \
            --name {{container_name}} \
            --restart unless-stopped \
            --network traefik-net \
            -v {{dist_dir}}:/usr/share/nginx/html:ro \
            -v {{conf_dir}}/default.conf:/etc/nginx/conf.d/default.conf:ro \
            --label traefik.enable=true \
            --label 'traefik.http.routers.nnfui.rule=Host(\`{{host_rule}}\`)' \
            --label traefik.http.routers.nnfui.entrypoints=websecure \
            --label traefik.http.routers.nnfui.tls.certresolver=letsencrypt \
            --label traefik.http.services.nnfui.loadbalancer.server.port={{container_port}} \
            nginx:alpine \
    "

restart:
    ssh {{droplet_user}}@{{droplet_ip}} "docker restart {{container_name}}"

status:
    ssh {{droplet_user}}@{{droplet_ip}} "docker ps -f name={{container_name}}"

logs:
    ssh {{droplet_user}}@{{droplet_ip}} "docker logs -f {{container_name}}"

ssh:
    ssh {{droplet_user}}@{{droplet_ip}}

# ── Legacy: full-image deploy (slow; kept as fallback) ──────────────────────
docker-build:
    docker build -t {{image_name}} .

deploy-image: docker-build
    docker save {{image_name}} | gzip > {{image_name}}.tar.gz
    ssh {{droplet_user}}@{{droplet_ip}} "mkdir -p {{remote_dir}}"
    scp {{image_name}}.tar.gz {{droplet_user}}@{{droplet_ip}}:{{remote_dir}}/
    ssh {{droplet_user}}@{{droplet_ip}} " \
        docker load < {{remote_dir}}/{{image_name}}.tar.gz && \
        docker stop {{container_name}} 2>/dev/null; \
        docker rm {{container_name}} 2>/dev/null; \
        docker run -d \
            --name {{container_name}} \
            --restart unless-stopped \
            --network traefik-net \
            --label traefik.enable=true \
            --label 'traefik.http.routers.nnfui.rule=Host(\`{{host_rule}}\`)' \
            --label traefik.http.routers.nnfui.entrypoints=websecure \
            --label traefik.http.routers.nnfui.tls.certresolver=letsencrypt \
            --label traefik.http.services.nnfui.loadbalancer.server.port={{container_port}} \
            {{image_name}} && \
        rm -f {{remote_dir}}/{{image_name}}.tar.gz && \
        docker image prune -f \
    "
    rm -f {{image_name}}.tar.gz
    docker image prune -f
