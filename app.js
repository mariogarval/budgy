const fileInput = document.getElementById('fileInput');
const analyzeBtn = document.getElementById('analyzeBtn');
const statusEl = document.getElementById('status');
const transactionsTable = document.getElementById('transactionsTable');
const summaryList = document.getElementById('summaryList');
const budgetList = document.getElementById('budgetList');
const microSpendingEl = document.getElementById('microSpending');
const reviewQueueEl = document.getElementById('reviewQueue');
const reviewItemTemplate = document.getElementById('reviewItemTemplate');

const categoryRules = [
  { category: 'Comida rápida / Cafés', regex: /uber\s?eats|rappi|didi\s?food|starbucks|caf[eé]|snack|oxxo|7\s?eleven/i },
  { category: 'Streaming / Suscripciones', regex: /spotify|netflix|youtube|prime|disney|apple\s?music|suscrip/i },
  { category: 'Transporte', regex: /uber|didi|cabify|gasolina|peaje|caseta/i },
  { category: 'Servicios', regex: /telmex|cfe|agua|internet|luz|gas/i },
  { category: 'Renta / Hipoteca', regex: /renta|arrendamiento|hipoteca/i },
  { category: 'Salud', regex: /farmacia|hospital|medic/i },
  { category: 'Ingreso', regex: /nomina|n[oó]mina|pago recibido|transferencia recibida|dep[oó]sito/i },
];

const state = {
  transactions: [],
  reviewItems: [],
};

analyzeBtn.addEventListener('click', async () => {
  const files = [...fileInput.files];
  if (!files.length) {
    statusEl.textContent = 'Selecciona al menos un archivo antes de analizar.';
    return;
  }

  statusEl.textContent = 'Leyendo documentos...';
  analyzeBtn.disabled = true;

  const transactions = [];
  for (const file of files) {
    try {
      const text = await extractTextFromFile(file);
      const inferred = inferTransactions(text, file.name);
      transactions.push(...inferred);
      statusEl.textContent = `Procesado: ${file.name} (${inferred.length} movimientos detectados)`;
    } catch (error) {
      console.error(error);
      statusEl.textContent = `No se pudo leer ${file.name}. Intenta un archivo más nítido.`;
    }
  }

  state.transactions = deduplicate(transactions);
  state.reviewItems = detectUncertainDuplicates(state.transactions);

  renderAll();
  analyzeBtn.disabled = false;
  statusEl.textContent = `Análisis listo. ${state.transactions.length} movimientos organizados.`;
});

async function extractTextFromFile(file) {
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    return extractPdfText(file);
  }
  if (file.type.startsWith('image/')) {
    return extractImageText(file);
  }
  throw new Error('Formato no soportado');
}

async function extractPdfText(file) {
  const arrayBuffer = await file.arrayBuffer();
  const pdfjsLib = window['pdfjs-dist/build/pdf'];
  if (!pdfjsLib) {
    throw new Error('PDF.js no cargó correctamente');
  }
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const chunks = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const pageText = content.items.map((item) => item.str).join(' ');
    chunks.push(pageText);
  }

  return chunks.join('\n');
}

async function extractImageText(file) {
  const result = await Tesseract.recognize(file, 'spa+eng');
  return result.data.text;
}

function inferTransactions(text, sourceName) {
  const lines = text
    .split(/\n|\r/)
    .map((line) => line.trim())
    .filter(Boolean);

  const transactions = [];
  for (const line of lines) {
    const dateMatch = line.match(/(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/);
    const amountMatch = line.match(/(-?\$?\s?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?)/g);

    if (!dateMatch || !amountMatch) {
      continue;
    }

    const rawAmount = amountMatch[amountMatch.length - 1];
    const amount = normalizeAmount(rawAmount);
    if (!Number.isFinite(amount) || amount === 0) {
      continue;
    }

    const description = line
      .replace(dateMatch[1], '')
      .replace(rawAmount, '')
      .replace(/\s+/g, ' ')
      .trim();

    const isIncomeByText = /abono|dep[oó]sito|recibido|nomina|n[oó]mina|ingreso/i.test(line);
    const type = amount < 0 || /cargo|compra|pago|retiro/i.test(line)
      ? 'egreso'
      : isIncomeByText
        ? 'ingreso'
        : amount > 0
          ? 'ingreso'
          : 'egreso';

    const normalizedAmount = Math.abs(amount);
    const category = categorize(description, type);

    transactions.push({
      id: crypto.randomUUID(),
      date: normalizeDate(dateMatch[1]),
      source: sourceName,
      description: description || 'Sin descripción',
      type,
      amount: normalizedAmount,
      category,
      fingerprint: `${normalizeDate(dateMatch[1])}|${normalizedAmount.toFixed(2)}|${description.toLowerCase()}`,
    });
  }

  return transactions;
}

function normalizeDate(rawDate) {
  const [d, m, y] = rawDate.split(/[\/\-]/).map(Number);
  const year = y < 100 ? 2000 + y : y;
  const iso = new Date(year, m - 1, d).toISOString();
  return iso.slice(0, 10);
}

function normalizeAmount(rawAmount) {
  const cleaned = rawAmount
    .replace(/\$/g, '')
    .replace(/\s/g, '')
    .replace(/\.(?=\d{3}(\D|$))/g, '')
    .replace(',', '.');
  return Number(cleaned);
}

function categorize(description, type) {
  if (type === 'ingreso') {
    return 'Ingreso';
  }
  for (const rule of categoryRules) {
    if (rule.regex.test(description)) {
      return rule.category;
    }
  }
  return 'Otros';
}

function deduplicate(transactions) {
  const byFingerprint = new Map();
  for (const tx of transactions) {
    if (!byFingerprint.has(tx.fingerprint)) {
      byFingerprint.set(tx.fingerprint, tx);
    }
  }
  return [...byFingerprint.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function detectUncertainDuplicates(transactions) {
  const reviews = [];
  const sorted = [...transactions].sort((a, b) => a.date.localeCompare(b.date));

  for (let i = 0; i < sorted.length; i += 1) {
    for (let j = i + 1; j < sorted.length; j += 1) {
      if (sorted[i].type !== sorted[j].type) continue;
      const amountDiff = Math.abs(sorted[i].amount - sorted[j].amount);
      const sameDay = sorted[i].date === sorted[j].date;
      const descriptionSimilarity = similarity(sorted[i].description, sorted[j].description);

      if (sameDay && amountDiff <= 2 && descriptionSimilarity >= 0.65) {
        reviews.push({ a: sorted[i], b: sorted[j] });
      }
    }
  }

  return reviews.slice(0, 12);
}

function similarity(a, b) {
  const sa = new Set(a.toLowerCase().split(/\s+/));
  const sb = new Set(b.toLowerCase().split(/\s+/));
  const intersection = [...sa].filter((w) => sb.has(w)).length;
  const union = new Set([...sa, ...sb]).size;
  return union ? intersection / union : 0;
}

function renderAll() {
  renderTransactions();
  renderSummary();
  renderBudget();
  renderMicroSpending();
  renderReviewQueue();
}

function renderTransactions() {
  transactionsTable.innerHTML = '';
  for (const tx of state.transactions) {
    const row = document.createElement('tr');
    row.innerHTML = `
      <td>${tx.date}</td>
      <td>${tx.source}</td>
      <td>${tx.description}</td>
      <td>${tx.type}</td>
      <td class="amount ${tx.type === 'ingreso' ? 'income' : 'expense'}">$${tx.amount.toFixed(2)}</td>
      <td>${tx.category}</td>
    `;
    transactionsTable.appendChild(row);
  }
}

function renderSummary() {
  const incomes = state.transactions.filter((t) => t.type === 'ingreso');
  const expenses = state.transactions.filter((t) => t.type === 'egreso');
  const totalIncome = sum(incomes.map((t) => t.amount));
  const totalExpense = sum(expenses.map((t) => t.amount));
  const balance = totalIncome - totalExpense;

  summaryList.innerHTML = [
    `Ingresos detectados: $${totalIncome.toFixed(2)}`,
    `Egresos detectados: $${totalExpense.toFixed(2)}`,
    `Balance neto: $${balance.toFixed(2)}`,
    `Número de cuentas/fuentes: ${new Set(state.transactions.map((t) => t.source)).size}`,
  ]
    .map((item) => `<li>${item}</li>`)
    .join('');
}

function renderBudget() {
  const expenses = state.transactions.filter((t) => t.type === 'egreso');
  const byCategory = groupBy(expenses, (tx) => tx.category);
  const total = sum(expenses.map((t) => t.amount));

  const budget = Object.entries(byCategory)
    .map(([category, txs]) => {
      const spent = sum(txs.map((t) => t.amount));
      const suggested = spent * 0.9;
      const share = total ? ((spent / total) * 100).toFixed(1) : '0.0';
      return { category, spent, suggested, share };
    })
    .sort((a, b) => b.spent - a.spent)
    .slice(0, 8);

  budgetList.innerHTML = budget
    .map(
      (item) =>
        `<li><strong>${item.category}</strong>: gastado $${item.spent.toFixed(2)} (${item.share}% del total), presupuesto sugerido $${item.suggested.toFixed(2)}</li>`,
    )
    .join('');
}

function renderMicroSpending() {
  const candidates = state.transactions.filter(
    (tx) => tx.type === 'egreso' && tx.amount <= 250 && tx.category !== 'Renta / Hipoteca',
  );
  const byDescription = groupBy(candidates, (tx) => tx.description.toLowerCase());

  const recurrent = Object.values(byDescription)
    .filter((group) => group.length >= 3)
    .map((group) => ({
      description: group[0].description,
      count: group.length,
      total: sum(group.map((tx) => tx.amount)),
      category: group[0].category,
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  microSpendingEl.innerHTML = recurrent.length
    ? recurrent
        .map(
          (item) =>
            `<div><span class="chip">${item.category}</span><strong>${item.description}</strong>: ${item.count} veces, impacto acumulado $${item.total.toFixed(2)}</div>`,
        )
        .join('')
    : '<p>No se detectaron gastos hormiga recurrentes con suficiente evidencia aún.</p>';
}

function renderReviewQueue() {
  reviewQueueEl.innerHTML = '';
  if (!state.reviewItems.length) {
    reviewQueueEl.innerHTML = '<p>Sin dudas pendientes. El sistema pudo clasificar todo automáticamente.</p>';
    return;
  }

  for (const item of state.reviewItems) {
    const node = reviewItemTemplate.content.firstElementChild.cloneNode(true);
    node.querySelector('p').textContent = `¿Estas dos transacciones son duplicadas? ${item.a.date} - ${item.a.description} ($${item.a.amount.toFixed(2)}) vs ${item.b.date} - ${item.b.description} ($${item.b.amount.toFixed(2)})`;

    node.querySelectorAll('button').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.dataset.action === 'same') {
          state.transactions = state.transactions.filter((tx) => tx.id !== item.b.id);
        }
        state.reviewItems = state.reviewItems.filter((review) => review !== item);
        renderAll();
      });
    });

    reviewQueueEl.appendChild(node);
  }
}

function groupBy(items, selector) {
  return items.reduce((acc, item) => {
    const key = selector(item);
    if (!acc[key]) acc[key] = [];
    acc[key].push(item);
    return acc;
  }, {});
}

function sum(values) {
  return values.reduce((acc, curr) => acc + curr, 0);
}
