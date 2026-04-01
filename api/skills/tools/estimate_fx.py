from datetime import datetime, timezone

# Dummy FX rates (source_currency → dest_currency)
_FX_RATES: dict[tuple[str, str], float] = {
    ("AED", "INR"): 22.65,
    ("AED", "PKR"): 77.80,
    ("AED", "PHP"): 15.42,
    ("AED", "BDT"): 29.55,
    ("AED", "LKR"): 83.10,
    ("AED", "NPR"): 36.20,
    ("AED", "USD"): 0.272,
    ("AED", "GBP"): 0.215,
    ("AED", "EUR"): 0.250,
    ("AED", "SGD"): 0.368,
}

_DEFAULT_RATE = 1.0


def estimate_fx(
    dest_currency: str,
    amount: float = 1.0,
    source_currency: str = "AED",
) -> dict:
    """
    Estimate the exchange rate and converted amount for a remittance route.

    Args:
        dest_currency:   Receiving currency code (e.g. "INR").
        amount:          Transfer amount in source currency. Defaults to 1.0.
        source_currency: Sending currency code. Defaults to "AED".

    Returns:
        dict with:
            rate (float):             Exchange rate per 1 unit of source currency.
            converted_amount (float): Estimated amount in destination currency.
            current_time (str):       ISO timestamp of the estimate.
    """
    route = (source_currency.upper(), dest_currency.upper())
    rate = _FX_RATES.get(route, _DEFAULT_RATE)
    converted_amount = round(amount * rate, 2)

    return {
        "rate": rate,
        "converted_amount": converted_amount,
        "current_time": datetime.now(timezone.utc).isoformat(),
    }