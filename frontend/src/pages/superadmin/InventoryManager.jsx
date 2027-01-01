import { useEffect, useState } from "react";
import api from "../../api/client";

export default function InventoryManager() {
  const [items, setItems] = useState([]);
  const [form, setForm] = useState({ name: "", category: "", unit: "piece", price: "", stockQty: "" });

  const load = () => api.get("/inventory").then((res) => setItems(res.data));
  useEffect(() => { load(); }, []);

  const addItem = async (e) => {
    e.preventDefault();
    await api.post("/inventory", { ...form, price: Number(form.price), stockQty: Number(form.stockQty) });
    setForm({ name: "", category: "", unit: "piece", price: "", stockQty: "" });
    load();
  };

  return (
    <div>
      <div className="card" style={{ marginBottom: 24 }}>
        <h3>Add Hardware / Material</h3>
        <form onSubmit={addItem} className="grid-4">
          <div className="field"><label>Name</label><input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div className="field"><label>Category</label><input required value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></div>
          <div className="field"><label>Price (₱)</label><input type="number" required value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></div>
          <div className="field"><label>Stock Qty</label><input type="number" required value={form.stockQty} onChange={(e) => setForm({ ...form, stockQty: e.target.value })} /></div>
        </form>
        <button className="btn btn-primary" onClick={addItem}>Add Item</button>
      </div>

      <div className="card">
        <h3>Inventory</h3>
        <table className="table">
          <thead><tr><th>Name</th><th>Category</th><th>Price</th><th>Stock</th></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id}>
                <td>{i.name}</td>
                <td>{i.category}</td>
                <td>₱{Number(i.price).toLocaleString()}</td>
                <td>{i.stockQty} {i.stockQty <= i.lowStockThreshold && "⚠️ Low"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
