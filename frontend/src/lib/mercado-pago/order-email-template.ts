import type { Buyer, CheckoutItem } from "./checkout-validation";
import { carrierTrackingUrl } from "./shipping";

export type OrderEmailEvent = "purchase_confirmed" | "order_shipped";

type EmailItem = CheckoutItem & { imageUrl?: string | null; color?: string | null; size?: string | null };
type EmailOrder = {
  id: string;
  buyer: Pick<Buyer, "name" | "street" | "exterior" | "interior" | "neighborhood" | "city" | "state" | "postalCode">;
  items: EmailItem[];
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  orderUrl: string;
};
type EmailNotice =
  | { event: "purchase_confirmed"; date: string }
  | { event: "order_shipped"; date: string; carrier: string; tracking: string };

const baseFont = "Arial,Helvetica,sans-serif";
const headingFont = "Georgia,'Times New Roman',serif";
const ink = "#242d25";
const muted = "#5d675c";
const line = "#deded2";
const paper = "#fffefa";
const warm = "#f9f7ef";
const sage = "#ebeee4";
const accent = "#354d38";
const dateFormat = new Intl.DateTimeFormat("es-MX", {
  dateStyle: "long", timeZone: "America/Mexico_City",
});
const money = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" });
const amount = (cents: number) => money.format(cents / 100);

export function escapeEmail(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function table(content: string, style = "") {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;${style}">${content}</table>`;
}

function button(label: string, url: string) {
  return table(`<tr><td align="center" bgcolor="${accent}" style="border-radius:5px;mso-padding-alt:12px 16px">
    <a href="${escapeEmail(url)}" style="display:block;padding:12px 16px;color:#ffffff;text-decoration:none;font:700 14px/20px ${baseFont}">${label}</a>
  </td></tr>`);
}

function itemDetail(item: EmailItem) {
  return [item.color, item.size && "Talla " + item.size, item.quantity + (item.quantity === 1 ? " pieza" : " piezas")]
    .filter(Boolean).join(" · ");
}

function purchaseItems(items: EmailItem[]) {
  return table(items.map((item) => `<tr>
    ${item.imageUrl ? `<td width="62" valign="middle" style="width:62px;padding:10px 10px 10px 0">
      <img src="${escapeEmail(item.imageUrl)}" width="52" alt="" style="display:block;width:52px;height:auto;border:0;border-radius:4px">
    </td>` : '<td width="1" style="width:1px"></td>'}
    <td valign="middle" style="padding:10px 8px 10px 0;word-break:break-word">
      <strong>${escapeEmail(item.title)}</strong><br><span style="color:${muted};font-size:12px">${escapeEmail(itemDetail(item))}</span>
    </td>
    <td valign="middle" align="right" nowrap style="padding:10px 0;font-size:13px">${amount(item.unitCents * item.quantity)}</td>
  </tr>`).join(""), `border-block:1px solid ${line};border-top:1px solid ${line};border-bottom:1px solid ${line};margin-bottom:12px`);
}

function purchaseTotals({ subtotalCents, shippingCents, totalCents }: EmailOrder) {
  return table(`<tr><td style="color:${muted};padding:3px 0">Subtotal</td><td align="right">${amount(subtotalCents)}</td></tr>
    <tr><td style="color:${muted};padding:3px 0 9px">Envío</td><td align="right" style="padding-bottom:9px">${amount(shippingCents)}</td></tr>
    <tr><td style="border-top:1px solid ${line};padding:9px 0 0"><strong>Total pagado</strong></td>
    <td align="right" style="border-top:1px solid ${line};padding-top:9px"><strong>${amount(totalCents)} MXN</strong></td></tr>`);
}

function trackingBlock(carrier: string, tracking: string, url: string | null, note: string, orderUrl: string) {
  return table(`<tr><td bgcolor="${warm}" style="padding:15px;border:1px solid ${line};border-radius:7px">
    <p style="margin:0 0 8px;color:${muted};font-size:12px">Paquetería<br><strong style="color:${ink};font-size:14px">${escapeEmail(carrier)}</strong></p>
    <p style="margin:0 0 12px;color:${muted};font-size:12px">Número de guía<br>
      <strong style="color:${accent};font:700 16px/22px Consolas,monospace;word-break:break-all">${escapeEmail(tracking)}</strong></p>
    ${button(url ? "Rastrear mi pedido" : "Ver mi pedido", url ?? orderUrl)}
    <p style="margin:10px 0 0;color:${muted};font-size:12px">${note}</p>
  </td></tr>`);
}

export function renderOrderEmail(order: EmailOrder, notice: EmailNotice) {
  const folio = "#" + order.id.slice(0, 8).toUpperCase();
  const firstName = order.buyer.name.trim().split(/\s+/)[0];
  const date = dateFormat.format(new Date(notice.date));
  const shipped = notice.event === "order_shipped";
  const subject = (shipped ? "Tu pedido ya fue enviado" : "Confirmamos tu compra") + " · " + folio;
  const headline = (shipped ? "Tu pedido va en camino, " : "Gracias por tu compra, ") + firstName + ".";
  const intro = shipped ? "Entregamos tu paquete a la paquetería." : "Recibimos tu pago y estamos preparando tu pedido.";
  const dateLabel = shipped ? "Enviado el " + date : date;
  const { name, street, exterior, interior, neighborhood, city, state, postalCode } = order.buyer;
  const address = [name, [street, exterior, interior && "Int. " + interior].filter(Boolean).join(" "),
    [neighborhood, city].filter(Boolean).join(", "), `${state}, C.P. ${postalCode}`];
  const items = order.items.map((item) => `${item.title} · ${itemDetail(item)}`);
  const trackingUrl = shipped ? carrierTrackingUrl(notice.carrier) : null;
  const trackingNote = trackingUrl
    ? "Copia la guía en el sitio de la paquetería. El primer movimiento puede tardar en aparecer."
    : "Consulta la guía con tu paquetería o responde a este correo si necesitas ayuda.";
  const details = shipped
    ? trackingBlock(notice.carrier, notice.tracking, trackingUrl, trackingNote, order.orderUrl) +
      `<p style="margin:16px 0 0"><strong>En este envío</strong><br><span style="color:${muted};font-size:12px">${items.map(escapeEmail).join("<br>")}</span></p>`
    : purchaseItems(order.items) + purchaseTotals(order);
  const html = `<!doctype html>
<html lang="es-MX"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeEmail(subject)}</title></head>
<body style="margin:0;background:#f1f0e8;color:${ink};font:14px/1.5 ${baseFont}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${intro}</div>
${table(`<tr><td align="center" style="padding:20px 10px">
  <!--[if mso]><table role="presentation" width="560"><tr><td><![endif]-->
  ${table(`<tr><td align="center" bgcolor="${warm}" style="padding:16px;color:${ink}">
    <div style="font:26px/30px ${headingFont};letter-spacing:5px">AVARIS</div>
    <div style="color:${muted};font-size:10px;letter-spacing:2px">MODA ATEMPORAL</div>
  </td></tr>
  <tr><td bgcolor="${sage}" style="padding:23px 24px;border-top:1px solid ${line}">
    <p style="margin:0 0 8px;color:${accent};font-size:11px;font-weight:700;letter-spacing:1px">${shipped ? "PEDIDO ENVIADO" : "PAGO CONFIRMADO · MERCADO PAGO"}</p>
    <h1 style="margin:0;color:${ink};font:32px/36px ${headingFont};word-break:break-word">${escapeEmail(headline)}</h1>
    <p style="margin:8px 0 0;color:${muted}">${intro}</p>
  </td></tr>
  <tr><td bgcolor="${paper}" style="padding:18px 24px 22px;color:${ink}">
    <p style="margin:0 0 14px"><strong>Pedido ${folio}</strong><br><span style="color:${muted};font-size:12px">${escapeEmail(dateLabel)}</span></p>
    ${details}
    <p style="margin:16px 0 ${shipped ? "0" : "16px"};word-break:break-word">
      <strong>Dirección de ${shipped ? "entrega" : "envío"}</strong><br><span style="color:${muted};font-size:12px">${address.map(escapeEmail).join("<br>")}</span>
    </p>
    ${shipped ? "" : button("Ver mi pedido", order.orderUrl)}
  </td></tr>
  <tr><td bgcolor="${warm}" style="padding:14px 24px;border-top:1px solid ${line};color:${muted};font-size:12px">
    ¿Necesitas ayuda? Responde a este correo.
  </td></tr>`, `max-width:560px;border:1px solid ${line};border-radius:9px;overflow:hidden;background:${paper}`)}
  <!--[if mso]></td></tr></table><![endif]-->
</td></tr>`)}
</body></html>`;
  const text = [
    "AVARIS MODA ATEMPORAL", "", headline, intro, "", "Pedido " + folio, dateLabel, ...items, "",
    ...(shipped
      ? [`Paquetería: ${notice.carrier}`, `Número de guía: ${notice.tracking}`, trackingNote, `Seguimiento: ${trackingUrl ?? order.orderUrl}`]
      : [`Subtotal: ${amount(order.subtotalCents)}`, `Envío: ${amount(order.shippingCents)}`, `Total pagado: ${amount(order.totalCents)} MXN`]),
    "", "Dirección de envío", ...address, "", `Ver mi pedido: ${order.orderUrl}`, "", "¿Necesitas ayuda? Responde a este correo.",
  ].join("\n");
  return { subject, html, text };
}
