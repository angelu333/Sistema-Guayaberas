import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdirSync } from "node:fs";

const root=process.argv[2];
const origin=process.argv[3]||"http://127.0.0.1:3007";
if(!root||!["127.0.0.1","localhost"].includes(new URL(origin).hostname)){
  throw new Error("Usar una instalacion temporal de Playwright y un servidor local.");
}
const {chromium}=await import(pathToFileURL(resolve(root,"node_modules/playwright/index.mjs")).href);
const browser=await chromium.launch({
  executablePath:process.env.CHROME_PATH||"C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless:true,
});
const tenantId="11111111-1111-4111-8111-11111111be7e";
const productId=randomUUID();const variantId=randomUUID();
const bundle={
  tenant:{id:tenantId,name:"Betel Pruebas",slug:"betel-pruebas",bannerText:"TIENDA DE PRUEBA",whatsapp:null},
  filterOptions:{modelos:[],colores:[],tallas:[],mangas:[]},
  catalog:[{
    id:variantId,tenantId,productId,colorId:"blanco",sizeId:"m",sleeveTypeId:"corta",
    sku:"PRUEBA-M",salePrice:100,totalStock:10,isActive:true,
    product:{id:productId,name:"Guayabera ficticia",description:"Producto ficticio",images:[],imageUrl:null},
    color:{id:"blanco",name:"Blanco",hexCode:"#FFFFFF"},
    size:{id:"m",name:"M"},sleeveType:{id:"corta",name:"Manga Corta"},
  }],
};
try{
  for(const [name,viewport] of [["desktop",{width:1280,height:900}],["mobile",{width:390,height:844}]]){
    const context=await browser.newContext({viewport,serviceWorkers:"block"});
    const page=await context.newPage();
    const errors=[];const attempts=[];
    page.on("pageerror",(error)=>errors.push(error.message));
    await page.route("**/*",async(route)=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==="/api/public-catalog")return route.fulfill({json:bundle});
      if(url.pathname==="/api/test-checkout"){
        if(route.request().method()==="GET")return route.fulfill({
          json:{enabled:true,connected:true,shippingCents:15000,postalCodes:["97000"]},
        });
        attempts.push(route.request().postDataJSON());
        return route.fulfill({status:503,json:{error:"Respuesta incierta de prueba. Reintenta el mismo pedido."}});
      }
      if(url.pathname.startsWith("/api/test-checkout/order/")) return route.fulfill({json:{
        id:randomUUID(),status:"paid",subtotalCents:10000,shippingCents:15000,totalCents:25000,fulfillment:"preparing",tracking:"",verifying:false,
        buyer:{name:"Ana Prueba",street:"Calle 60",exterior:"100",interior:"",neighborhood:"Centro",city:"Mérida",state:"Yucatán",postalCode:"97000"},
        items:[{variantId,title:"Guayabera ficticia",quantity:1}],
      }});
      if(url.pathname.startsWith("/api/"))return route.fulfill({status:404,json:{}});
      return route.continue();
    });
    await page.goto(origin+"/catalogo/betel-pruebas");
    await page.getByText("Guayabera ficticia",{exact:true}).click();
    await page.getByRole("button",{name:"Agregar al Pedido",exact:true}).click();
    await page.getByTitle("Cerrar ventana").waitFor({state:"hidden"});
    await page.getByRole("button",{name:/Mi Pedido \(/}).click();
    await page.getByRole("button",{name:"Comprar con tarjeta · Prueba",exact:true}).click();
    const dialog=page.getByRole("dialog",{name:"Datos de envío"});
    await dialog.waitFor();
    assert.equal(await dialog.evaluate((node)=>node.matches(":modal")),true);
    const box=await dialog.boundingBox();
    assert.ok(box.width>=viewport.width-5&&box.width<=viewport.width+5);
    const fields={name:"Comprador Ficticio",email:"prueba@example.com",phone:"9991234567",
      postalCode:"00000",city:"Merida",neighborhood:"Centro",street:"Calle 60",exterior:"100"};
    for(const [field,value] of Object.entries(fields))await dialog.locator('input[name="'+field+'"]').fill(value);
    await dialog.locator('select[name="state"]').selectOption("Yucatán");
    await dialog.getByRole("checkbox").check();
    assert.equal(await dialog.getByRole("button",{name:"Continuar a Mercado Pago"}).isDisabled(),true);
    await dialog.locator('input[name="postalCode"]').fill("97000");
    assert.equal(await dialog.getByRole("button",{name:"Continuar a Mercado Pago"}).isEnabled(),true);
    mkdirSync(resolve("../tmp/checkout-qa"),{recursive:true});
    await page.screenshot({path:resolve("../tmp/checkout-qa/betel-"+name+".png"),fullPage:true});
    await dialog.getByRole("button",{name:"Continuar a Mercado Pago"}).click();
    await dialog.getByRole("alert").waitFor();
    const retried=page.waitForResponse((response)=>
      new URL(response.url()).pathname==="/api/test-checkout"&&response.request().method()==="POST");
    await dialog.getByRole("button",{name:"Reintentar el mismo pedido"}).click();
    await retried;
    assert.equal(attempts.length,2);
    assert.equal(attempts[0].id,attempts[1].id);
    assert.deepEqual(attempts[0].buyer,attempts[1].buyer);
    assert.equal(attempts[0].tenantId,tenantId);
    assert.equal(attempts[0].expectedTotalCents,25000);
    assert.equal(attempts[0].items[0].variantId,variantId);
    assert.deepEqual(errors,[]);
    const privateLink="/catalogo/betel-pruebas/pedido/"+randomUUID()+"#"+"p".repeat(43);
    await page.evaluate((link)=>localStorage.setItem("betel-test-last-order",link),privateLink);
    await page.goto(origin+"/catalogo/betel-pruebas");
    assert.equal(await page.getByRole("link",{name:"Consultar mi último pedido de prueba"}).getAttribute("href"),privateLink);
    await page.goto(origin+privateLink);
    await page.getByRole("heading",{name:"Gracias por tu compra, Ana Prueba"}).waitFor();
    assert.equal(await page.getByText(/Calle 60 100/).isVisible(),true);
    assert.equal(await page.getByRole("button",{name:"Consultar pago"}).isVisible(),true);
    console.log("OK · "+name+" · catalogo, carrito, formulario, cobertura, reintento con mismo folio");
    await context.close();
  }
}finally{await browser.close();}
