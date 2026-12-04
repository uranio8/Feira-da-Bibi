# Feira da Bibi 🍃 — Sistema Completo de Gestão & Cardápio Online

Sistema web completo (celular + PC) desenvolvido sob medida para a **Feira da Bibi (Frutas Sob Encomenda & Pronta Entrega)**, substituindo planilhas de Excel em todas as etapas da feira de terça-feira.

## Funcionalidades Principais

1. **Feiras por Data (Ciclos de Terça-feira)**:
   - Crie uma nova edição a cada semana sem perder o histórico e o comparativo de lucro das semanas anteriores.
2. **Cardápio Online Público (`/cardapio`)**:
   - Link para enviar no WhatsApp ou colocar no Instagram onde o próprio cliente escolhe as frutas, informa endereço (ou retirada) e envia o pedido direto para o painel do casal.
   - Modos com 1 clique: **Aberto (Encomendas + Pronta Entrega)**, **Só Pronta Entrega (apenas saldos restantes)** ou **Fechado**.
3. **Precificação Híbrida (`Catálogo`)**:
   - Cada fruta pode ter **Preço Fixo divulgado antes** ou **Preço definido após a compra** (calculando automaticamente `Custo Médio + Markup %` e atualizando os pedidos em aberto com 1 clique).
4. **Lista de Compras CEASA + Calculadora de Lotes (`Compras`)**:
   - Soma todas as encomendas por fruta + meta extra planejada para pronta entrega.
   - Calculadora por **Unidade/Caixa** e por **Quilo (kg)** com **Preço Médio Ponderado** e sugestão automática de preço de venda.
   - Painel automático de **Pronta Entrega** (`Comprado − Pedidos − Quebras`) com botão de **Copiar Anúncio para WhatsApp**.
   - Controle de **Quebras/Perdas** (frutas amassadas/consumo) e **Despesas Operacionais** (combustível, embalagens).
5. **Separação na Balança & Cobrança Pix no WhatsApp (`Separação & Pix`)**:
   - Digite o **peso real da balança** em cada item, marque a sacola pronta e envie o resumo individual com **itens + taxa de entrega + total + chave Pix** direto no WhatsApp do cliente.
   - Controle rápido de **Pago** e **Entregue** + **Roteiro de Entregas** com link pro Google Maps.
6. **Segurança & Backup (`Ajustes`)**:
   - Protegido por **Senha do Casal** (senha inicial padrão: `1234` — altere na aba **Ajustes**).
   - Exportação de pedidos em `.csv` (compatível com Excel) e Backup/Restauração completa em `.json`.

---

## Como rodar no seu computador

```bash
npm install
npm run dev
```

Acesse:
- **Painel do Casal:** http://localhost:5000 (Senha inicial: `1234`)
- **Cardápio dos Clientes:** http://localhost:5000/cardapio

---

## Como publicar no Replit (Sincronizado para o Casal)

1. Crie um novo Repl no Replit (ou importe esta pasta / repositório GitHub).
2. **(Recomendado para não perder dados ao republicar):** No painel lateral do Replit, abra a ferramenta **PostgreSQL / Database** e crie um banco de dados — o Replit criará automaticamente a variável `DATABASE_URL` e o sistema salvará tudo lá sem precisar configurar nada!
   *(Sem `DATABASE_URL`, o sistema salva automaticamente no arquivo local `data/feira-da-bibi.json`).*
3. Nos **Secrets** do Replit (opcional), você pode definir:
   - `SESSION_SECRET`: uma frase secreta qualquer para assinar os logins
   - `ADMIN_PIN`: se quiser fixar uma senha mestra via variável de ambiente (caso contrário, troque direto na aba **Ajustes** do painel!)
4. Clique em **Run** ou **Deploy** (`npm run build` + `npm run start`, já configurados no arquivo `.replit`).
