"""Lifecycle emission factors, gCO2e per kWh generated.

Source: IPCC AR5 WG3 Annex III (2014), Table A.III.2, median lifecycle values.
https://www.ipcc.ch/site/assets/uploads/2018/02/ipcc_wg3_ar5_annex-iii.pdf

Oil is not in that table. 650 is our own rounded assumption; EIA reports no
oil generation for ERCOT, so it does not affect the Texas numbers.
"""

FACTORS: dict[str, float] = {
    "coal": 820.0,
    "gas": 490.0,       # combined cycle; older gas plants emit more
    "oil": 650.0,       # assumption, see above
    "nuclear": 12.0,
    "hydro": 24.0,
    "solar": 48.0,      # utility-scale PV
    "wind": 11.0,       # onshore
    "geothermal": 38.0,
}
