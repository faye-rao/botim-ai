from estimate_fee import estimate_fee
from estimate_fx import estimate_fx

# ── estimate_fee ──────────────────────────────────────────
print("=== estimate_fee ===")

print(estimate_fee(dest_currency="INR", amount=500))
print(estimate_fee(dest_currency="PKR", amount=1000))
print(estimate_fee(dest_currency="USD", amount=200))
print(estimate_fee(dest_currency="XYZ", amount=100))  # default rate

# ── estimate_fx ───────────────────────────────────────────
print("\n=== estimate_fx ===")

print(estimate_fx(dest_currency="INR", amount=500))
print(estimate_fx(dest_currency="PKR", amount=1000))
print(estimate_fx(dest_currency="USD", amount=200))
print(estimate_fx(dest_currency="XYZ", amount=100))   # default rate
print(estimate_fx(dest_currency="INR"))               # default amount=1.0