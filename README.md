# Stack do Plane da SEMEC (Portainer)

Branch só com o compose da stack, que o Portainer lê (Repository → refs/heads/stack, compose path `docker-compose.yml`).
O Portainer não aceita clonar a branch `semec` porque ela tem um symlink do upstream.

A fonte é `deployments/semec/docker-compose.yml` na branch `semec`: mude lá e copie para cá.
As variáveis (senhas e tokens) ficam só no painel da stack no Portainer, nunca aqui.
