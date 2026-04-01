from datetime import datetime, timezone

# Dummy fee rates per route (source_currency → dest_currency)
_FEE_RATES: dict[tuple[str, str], float] = {
    ("AED", "INR"): 0.012,
    ("AED", "PKR"): 0.015,
    ("AED", "PHP"): 0.018,
    ("AED", "BDT"): 0.020,
    ("AED", "LKR"): 0.022,
    ("AED", "NPR"): 0.025,
    ("AED", "USD"): 0.008,
    ("AED", "GBP"): 0.010,
}

_DEFAULT_RATE = 0.030


def estimate_fee(
    dest_currency: str,
    amount: float,
    source_currency: str = "AED",
) -> dict:
    """
    Estimate the handling fee for a remittance route.

    Args:
        dest_currency:   Receiving currency code (e.g. "INR").
        amount:          Transfer amount in source currency.
        source_currency: Sending currency code. Defaults to "AED".

    Returns:
        dict with:
            fee_amount (float): Estimated fee in source currency.
            current_time (str): ISO timestamp of the estimate.
    """
    route = (source_currency.upper(), dest_currency.upper())
    rate = _FEE_RATES.get(route, _DEFAULT_RATE)
    fee_amount = round(amount * rate, 2)

    return {
        "fee_amount": fee_amount,
        "current_time": datetime.now(timezone.utc).isoformat(),
    }