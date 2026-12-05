import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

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
const avaris=process.argv.includes("--avaris");
const live=avaris || process.argv.includes("--live");
const tenantId=avaris ? "37e0744c-f7fe-4e4d-8d99-aeaf4ba7aa06" : live ? "98cb8d7c-202e-4cf0-857f-601abfe6b5ac" : "11111111-1111-4111-8111-11111111be7e";
const slug=avaris ? "avaris-moda-atemporal" : live ? "guayaberas-betel" : "betel-pruebas";
const catalogPath="/catalogo/"+slug;
const endpoint=avaris ? "/api/checkout-avaris" : live ? "/api/checkout" : "/api/test-checkout";
const pilotKey="a".repeat(43);
const productId=randomUUID();const variantId=randomUUID();
const output=mkdtempSync(join(tmpdir(), "guayabera-checkout-qa-"));
console.log("Capturas de prueba: " + output);
const bundle={
  tenant:{id:tenantId,name:avaris ? "Avaris Moda Atemporal" : live ? "Guayaberas Betel" : "Betel Pruebas",slug,bannerText:null,whatsapp:null},
  filterOptions:{modelos:[],colores:[],tallas:[{id:"m",name:"M"}],mangas:[]},
  catalog:[{
    id:variantId,tenantId,productId,colorId:"blanco",sizeId:"m",sleeveTypeId:"corta",
    sku:"PRUEBA-M",salePrice:100,totalStock:avaris ? 2 : 10,isActive:true,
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
    let directPurchase=false;
    page.on("pageerror",(error)=>errors.push(error.message));
    await page.route("**/*",async(route)=>{
      const url=new URL(route.request().url());
      if(live && url.href==="https://postali.app/api/v1/mx/cp/44100"){
        return route.fulfill({headers:{"Access-Control-Allow-Origin":"*"},json:{
          cp:"44100",estado:"Jalisco",municipio:"Guadalajara",asentamientos:[{nombre:"Centro"}],
        }});
      }
      if(url.origin!==origin)return route.abort();
      if(url.pathname==="/api/public-catalog")return route.fulfill({json:bundle});
      if(url.pathname===endpoint){
        if(live && route.request().headers()["x-betel-pilot-key"]!==pilotKey){
          return route.fulfill({json:{enabled:false}});
        }
        if(route.request().method()==="GET")return route.fulfill({
          json:{enabled:true,connected:true,shippingCents:15000,...(live ? {} : {postalCodes:["97000"]})},
        });
        attempts.push(route.request().postDataJSON());
        if(directPurchase) return route.fulfill({status:409,json:{error:"Existencia insuficiente en la prueba."}});
        return route.fulfill({status:503,json:{error:"Respuesta incierta de prueba. Reintenta el mismo pedido."}});
      }
      if(url.pathname.startsWith(endpoint+"/order/")) return route.fulfill({json:{
        id:randomUUID(),status:"paid",subtotalCents:10000,shippingCents:15000,totalCents:25000,fulfillment:"preparing",tracking:"",verifying:false,
        buyer:{name:"Ana Prueba",street:"Calle 60",exterior:"100",interior:"",neighborhood:"Centro",city:"Mérida",state:"Yucatán",postalCode:"97000"},
        items:[{variantId,title:"Guayabera ficticia",quantity:1}],
      }});
      if(url.pathname.startsWith("/api/"))return route.fulfill({status:404,json:{}});
      return route.continue();
    });
    await page.goto(origin+catalogPath+(live ? "#compra-piloto="+pilotKey : ""),{waitUntil:"domcontentloaded",timeout:60000});
    if(live && name==="desktop"){
      await page.getByText("Guayabera ficticia",{exact:true}).waitFor();
      const sizeFilter=page.locator("select").filter({has:page.locator('option[value="M"]')});
      await sizeFilter.selectOption("M");
      await page.waitForURL((url)=>url.searchParams.get("talla")==="M" && !url.hash);
    }
    await page.getByText("Guayabera ficticia",{exact:true}).click();
    await page.getByRole("button",{name:"Agregar al Pedido",exact:true}).click();
    await page.getByTitle("Cerrar ventana").waitFor({state:"hidden"});
    if(avaris){
      await page.getByText("Guayabera ficticia",{exact:true}).click();
      await page.getByRole("button",{name:"Aumentar cantidad"}).click();
      const buyNow=page.getByRole("button",{name:"Comprar ahora",exact:true});
      await buyNow.waitFor();
      await page.getByRole("button",{name:"Aumentar cantidad"}).click();
      assert.equal(await buyNow.isDisabled(),true);
      await page.getByRole("button",{name:"Reducir cantidad"}).click();
      await buyNow.click();
      const direct=page.getByRole("dialog",{name:"Datos de envío"});
      await direct.getByText("Cant. 2",{exact:false}).waitFor();
      await direct.getByRole("button",{name:"Volver al producto"}).click();
      await buyNow.click();
      await direct.getByText("Cant. 2",{exact:false}).waitFor();
      const address={name:"Comprador Ficticio",email:"prueba@example.com",phone:"9991234567",
        postalCode:"97000",city:"Mérida",neighborhood:"Centro",street:"Calle 60",exterior:"100"};
      for(const [field,value] of Object.entries(address)) await direct.locator('input[name="'+field+'"]').fill(value);
      await direct.locator('select[name="state"]').selectOption("Yucatán");
      directPurchase=true;
      await direct.getByRole("button",{name:"Continuar a Mercado Pago"}).click();
      await direct.getByText("Existencia insuficiente en la prueba.",{exact:true}).waitFor();
      assert.deepEqual(attempts.splice(0).map(({items,expectedTotalCents})=>({items,expectedTotalCents})),[
        {items:[{variantId,quantity:2}],expectedTotalCents:35000},
      ]);
      directPurchase=false;
      await direct.getByRole("button",{name:"Volver al producto"}).click();
      await page.getByTitle("Cerrar ventana").click();
      assert.equal(await page.getByRole("button",{name:/Mi Pedido \(1 prenda\)/}).isVisible(),true);
    }
    await page.getByRole("button",{name:/Mi Pedido \(/}).click();
    await page.getByRole("button",{name:live ? "Comprar con tarjeta" : "Comprar con tarjeta · Prueba",exact:true}).click();
    const dialog=page.getByRole("dialog",{name:"Datos de envío"});
    await dialog.waitFor();
    if(live) assert.equal(new URL(page.url()).hash,"");
    assert.equal(await dialog.evaluate((node)=>node.matches(":modal")),true);
    const box=await dialog.boundingBox();
    assert.ok(box.width>=viewport.width-5&&box.width<=viewport.width+5);
    const fields={name:"Comprador Ficticio",email:"prueba@example.com",phone:"9991234567",
      postalCode:live ? "4410" : "00000",city:"Merida",neighborhood:"Centro",street:"Calle 60",exterior:"100"};
    for(const [field,value] of Object.entries(fields))await dialog.locator('input[name="'+field+'"]').fill(value);
    await dialog.locator('select[name="state"]').selectOption("Yucatán");
    if(live) assert.equal(await dialog.getByRole("checkbox").count(),0);
    else await dialog.getByRole("checkbox").check();
    assert.equal(await dialog.getByRole("button",{name:"Continuar a Mercado Pago"}).isDisabled(),true);
    await dialog.locator('input[name="postalCode"]').fill(live ? "44100" : "97000");
    if(live){
      await dialog.getByRole("button",{name:"Usar Guadalajara, Jalisco"}).click();
      assert.equal(await dialog.locator('select[name="state"]').inputValue(),"Jalisco");
    }
    assert.equal(await dialog.getByRole("button",{name:"Continuar a Mercado Pago"}).isEnabled(),true);
    await page.screenshot({path:join(output,"betel-"+name+".png"),fullPage:true});
    await dialog.getByRole("button",{name:"Continuar a Mercado Pago"}).click();
    await dialog.getByRole("alert").waitFor();
    const retried=page.waitForResponse((response)=>
      new URL(response.url()).pathname===endpoint&&response.request().method()==="POST");
    await dialog.getByRole("button",{name:"Reintentar el mismo pedido"}).click();
    await retried;
    assert.equal(attempts.length,2);
    assert.equal(attempts[0].id,attempts[1].id);
    assert.deepEqual(attempts[0].buyer,attempts[1].buyer);
    assert.equal(attempts[0].tenantId,tenantId);
    assert.equal(attempts[0].buyer.postalCode,live ? "44100" : "97000");
    assert.equal(attempts[0].expectedTotalCents,25000);
    assert.equal(attempts[0].items[0].variantId,variantId);
    assert.deepEqual(errors,[]);
    const privateLink=catalogPath+"/pedido/"+randomUUID()+"#"+"p".repeat(43);
    await page.evaluate(({ key, link })=>localStorage.setItem(key,link),{
      key:avaris ? "avaris-live-last-order" : live ? "betel-live-last-order" : "betel-test-last-order",link:privateLink,
    });
    await page.goto(origin+catalogPath);
    assert.equal(await page.getByRole("link",{name:live ? "Consultar mi último pedido" : "Consultar mi último pedido de prueba",exact:true}).getAttribute("href"),privateLink);
    await page.goto(origin+privateLink);
    await page.getByRole("heading",{name:"Gracias por tu compra, Ana Prueba"}).waitFor();
    assert.equal(await page.getByText(live ? "Pago confirmado" : "Pago de prueba confirmado",{exact:true}).isVisible(),true);
    assert.equal(await page.getByText(/Calle 60 100/).isVisible(),true);
    assert.equal(await page.getByRole("button",{name:"Consultar pago"}).isVisible(),true);
    console.log("OK · "+name+" · catalogo, carrito, formulario, cobertura, reintento con mismo folio");
    await context.close();
  }
}finally{await browser.close();}
