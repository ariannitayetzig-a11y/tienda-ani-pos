// www/db.js - Motor SQLite local en teléfono/tablet para Tienda Ani
let sqliteConn = null;
let db = null;
let usingSQLite = false;

async function initDatabase() {
  try {
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorSQLite) {
      const { CapacitorSQLite, SQLiteConnection } = window.Capacitor.Plugins;
      sqliteConn = new SQLiteConnection(CapacitorSQLite);

      const retCC = await sqliteConn.checkConnectionsConsistency();
      const isConn = (await sqliteConn.isConnection("tienda_ani", false)).result;

      if (retCC.result && isConn) {
        db = await sqliteConn.retrieveConnection("tienda_ani", false);
      } else {
        db = await sqliteConn.createConnection("tienda_ani", false, "no-encryption", 1, false);
      }

      await db.open();
      usingSQLite = true;

      // Crear tablas SQL si no existen
      await db.execute(`
        CREATE TABLE IF NOT EXISTS productos (
          codigo TEXT PRIMARY KEY,
          nombre TEXT NOT NULL,
          precio REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS ventas (
          id INTEGER PRIMARY KEY,
          fecha TEXT NOT NULL,
          hora TEXT NOT NULL,
          total REAL NOT NULL
        );
        CREATE TABLE IF NOT EXISTS venta_detalle (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          venta_id INTEGER NOT NULL,
          codigo TEXT,
          nombre TEXT NOT NULL,
          precio REAL NOT NULL,
          FOREIGN KEY (venta_id) REFERENCES ventas(id)
        );
        CREATE TABLE IF NOT EXISTS configuracion (
          clave TEXT PRIMARY KEY,
          valor TEXT NOT NULL
        );
      `);

      // Cargar configuración (PINs y Logo)
      const cfgRes = await db.query("SELECT clave, valor FROM configuracion;");
      const cfgMap = {};
      if (cfgRes.values) {
        cfgRes.values.forEach(r => { cfgMap[r.clave] = r.valor; });
      }

      if (cfgMap.seller_pin) {
        sellerPin = cfgMap.seller_pin;
      } else {
        await dbSetConfig('seller_pin', sellerPin);
      }

      if (cfgMap.admin_pin) {
        adminPin = cfgMap.admin_pin;
      } else {
        await dbSetConfig('admin_pin', adminPin);
      }

      if (cfgMap.store_logo) {
        savedLogo = cfgMap.store_logo;
        document.getElementById('storeLogoImg').src = savedLogo;
        document.getElementById('loginLogoImg').src = savedLogo;
      }

      // Cargar productos desde SQLite
      const prodRes = await db.query("SELECT codigo, nombre, precio FROM productos;");
      catalog = {};
      if (prodRes.values && prodRes.values.length > 0) {
        prodRes.values.forEach(r => {
          catalog[r.codigo] = { name: r.nombre, price: r.precio };
        });
      } else {
        await dbSaveProduct("75010001", "Producto Ejemplo 1", 25.00);
        await dbSaveProduct("75010002", "Producto Ejemplo 2", 42.50);
      }

      // Cargar historial de ventas y detalles
      const ventasRes = await db.query("SELECT id, fecha, hora, total FROM ventas ORDER BY id ASC;");
      const detRes = await db.query("SELECT venta_id, codigo, nombre, precio FROM venta_detalle ORDER BY id ASC;");
      const detByVenta = {};
      if (detRes.values) {
        detRes.values.forEach(d => {
          if (!detByVenta[d.venta_id]) detByVenta[d.venta_id] = [];
          detByVenta[d.venta_id].push({ code: d.codigo || 'SIN-CODIGO', name: d.nombre, price: d.precio });
        });
      }

      salesHistory = [];
      if (ventasRes.values) {
        ventasRes.values.forEach(v => {
          salesHistory.push({
            id: v.id,
            date: v.fecha,
            time: v.hora,
            total: v.total,
            items: detByVenta[v.id] || []
          });
        });
      }

      const badge = document.getElementById('dbStatusBadge');
      if (badge) badge.innerText = "SQLite Activo";
    } else {
      loadFromLocalStorageFallback();
    }
  } catch (err) {
    console.error("Error SQLite, usando respaldo local:", err);
    loadFromLocalStorageFallback();
  }

  renderQuickPosList();
  renderInventoryTable();
  renderCart();
}

function loadFromLocalStorageFallback() {
  usingSQLite = false;
  const savedCat = JSON.parse(localStorage.getItem('pos_catalog'));
  if (savedCat) catalog = savedCat;
  const savedSales = JSON.parse(localStorage.getItem('pos_sales_history'));
  if (savedSales) salesHistory = savedSales;
  const badge = document.getElementById('dbStatusBadge');
  if (badge) badge.innerText = "Modo Web Local";
}

async function dbSetConfig(clave, valor) {
  if (usingSQLite && db) {
    await db.run("INSERT OR REPLACE INTO configuracion (clave, valor) VALUES (?, ?);", [clave, String(valor)]);
  }
  localStorage.setItem('pos_' + clave, String(valor));
}

async function dbSaveProduct(codigo, nombre, precio) {
  catalog[codigo] = { name: nombre, price: precio };
  if (usingSQLite && db) {
    await db.run("INSERT OR REPLACE INTO productos (codigo, nombre, precio) VALUES (?, ?, ?);", [codigo, nombre, precio]);
  }
  localStorage.setItem('pos_catalog', JSON.stringify(catalog));
}

async function dbDeleteProduct(codigo) {
  delete catalog[codigo];
  if (usingSQLite && db) {
    await db.run("DELETE FROM productos WHERE codigo = ?;", [codigo]);
  }
  localStorage.setItem('pos_catalog', JSON.stringify(catalog));
}

async function dbInsertSale(saleObj) {
  salesHistory.push(saleObj);
  if (usingSQLite && db) {
    await db.run(
      "INSERT INTO ventas (id, fecha, hora, total) VALUES (?, ?, ?, ?);",
      [saleObj.id, saleObj.date, saleObj.time, saleObj.total]
    );
    for (const item of saleObj.items) {
      await db.run(
        "INSERT INTO venta_detalle (venta_id, codigo, nombre, precio) VALUES (?, ?, ?, ?);",
        [saleObj.id, item.code, item.name, item.price]
      );
    }
  }
  localStorage.setItem('pos_sales_history', JSON.stringify(salesHistory));
}

async function dbSyncFullBackup(newCatalog, newSales, newAdminPin, newSellerPin) {
  catalog = newCatalog;
  salesHistory = newSales;
  adminPin = newAdminPin;
  sellerPin = newSellerPin;

  if (usingSQLite && db) {
    await db.execute("DELETE FROM productos; DELETE FROM venta_detalle; DELETE FROM ventas;");
    for (const [code, item] of Object.entries(catalog)) {
      await db.run("INSERT INTO productos (codigo, nombre, precio) VALUES (?, ?, ?);", [code, item.name, item.price]);
    }
    for (const sale of salesHistory) {
      await db.run("INSERT INTO ventas (id, fecha, hora, total) VALUES (?, ?, ?, ?);", [sale.id, sale.date, sale.time, sale.total]);
      for (const item of sale.items) {
        await db.run("INSERT INTO venta_detalle (venta_id, codigo, nombre, precio) VALUES (?, ?, ?, ?);", [sale.id, item.code, item.name, item.price]);
      }
    }
    await dbSetConfig('admin_pin', adminPin);
    await dbSetConfig('seller_pin', sellerPin);
  }
  localStorage.setItem('pos_catalog', JSON.stringify(catalog));
  localStorage.setItem('pos_sales_history', JSON.stringify(salesHistory));
  localStorage.setItem('pos_admin_pin', adminPin);
  localStorage.setItem('pos_seller_pin', sellerPin);
}