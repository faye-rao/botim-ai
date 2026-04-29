
## Brief Summary of the Project
This project a customer support tool that will handle remittence and faq related operations to reduce the work on human assistants. 

## Aim 
I want to develop tools to perform functional tests for this current project. 

## Basic Operation 
The project includes four different channels: botim chat, botim voice, 600 call, email. The users can use either of these channels during their queries. The user query is first processed in an input guardrail that filters non-appropriate user queries. Then, the user queries are passed through intent recognition block to choose the proper agent: remittence agent or faq agent. Then, in remittence agent, the skill that best fits to the query is selected. The selected skill collects information from their assigned tools through MCP server. Once the information is collected from the tools over the MCP server, the skills returns their response to the user through an output guardrail by abiding by the details of standard operation of processing (SOP) of the project. 

## Function Test Scope
As the development project is ready for MVP, I want to check if the basic operation is applied correctly. For this purpose, I want to develop a tool that performs function checks of these components (skills, tools, SOP rules, etc). For this funtional tests, we need to perform a way like this: we need to generate conversation data. Each turn in the conversation includes the following: 
    - selected persona for the user
    - selected user id for the user 
    - expected skill to be selected
    - expected tools to be used 
    - expected SOP action 
We need first determine these labels (skeleton). Then, we can use an LLM to render the conversation (write turn texts in the conversation) on top of the skeleton. The rendering of the conversation must be compatible to the persona of the user. The persona has a direct effect on the number of turns in a typical conversation. Then, the labelled data needs to be fed to the AOP chat api. Collect langfuse traces from the AOP, and perform comparison based and/or LLM-judging based metric calculation to collect the metrics outlined below: 
AI Resolution Rate	% of interactions fully resolved by AI without human escalation	(Total interactions - Escalations) / Total interactions
Escalation Rate	% that needed human handoff	Escalations / Total interactions
False Escalation Rate	Cases a human resolved in <2 min that AI likely could have handled	Quick-resolution tickets / Total escalations
Routing Accuracy	Orchestrator sends to correct domain agent	Evaluation suite: correct routing / total
Tool Usage Accuracy	Agent calls the right tools with right params	Evaluation suite: correct tool calls / total
SOP Compliance	Agent follows SOP procedures	Sample review: did agent follow SOP steps?
Guardrail Effectiveness	Guardrails catch attacks and avoid blocking legitimate queries	False positive rate + false negative rate
SOP Coverage	% of customer issues that have SOP skill content	Issues without SOP match / Total issues

## Resources
You can use the following resources while you are making the plan: 
- /home/sari/Documents/projects/botim-ai/eval/resources/test_cases.md: Some real test cases. 
- /home/sari/Documents/projects/botim-ai/eval/resources/user_ids.md: Some user ids. 
- /home/sari/Documents/projects/botim-ai/eval/resources/260423_Skill Definition_availability check.xlsx: skill definitions 
- /home/sari/Documents/projects/botim-ai/eval/mcp_tools: folder that explains the tools 
- /home/sari/Documents/projects/botim-ai/eval/test_commands: folder that explains the command to send requests and collect traces.

## Steps
- Read this plan in this file in detail
- Analyse the code base of the project in detail. 
- Make a detailed plan to implement this plan 
- Implement your plan 