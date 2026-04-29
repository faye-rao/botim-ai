export CORE42_API_KEY="441871d2046f4af98ff861d1817646fc"
export EVAL_MODEL="claude-sonnet-4.6" 
.venv/bin/python main.py full --run-id eval-$(date +%Y%m%d)
