# Expectation catalog

[Project overview](../README.md) · [Quick start](../README.md#try-the-example) · [CLI](../README.md#run-a-suite-from-the-terminal) · [Guide](guide.md)

Use each name and example argument object with `suite.add(type, kwargs)`. Replace the example column names with your own. See the [guide](guide.md) for parameters and data sources.

| Expectation | Example kwargs |
| --- | --- |
| `expect_column_distinct_values_to_be_in_set` | `{"column":"x","value_set":[1,2]}` |
| `expect_column_distinct_values_to_contain_set` | `{"column":"x","value_set":[2,4]}` |
| `expect_column_distinct_values_to_equal_set` | `{"column":"x","value_set":[1,2,4]}` |
| `expect_column_kl_divergence_to_be_less_than` | `{"column":"x","partition_object":{"values":[1,2,20],"weights":[0.5,0.25,0.25]},"threshold":0}` |
| `expect_column_max_to_be_between` | `{"column":"x","max_value":10}` |
| `expect_column_mean_to_be_between` | `{"column":"x","max_value":6}` |
| `expect_column_median_to_be_between` | `{"column":"x","max_value":2}` |
| `expect_column_min_to_be_between` | `{"column":"x","min_value":1}` |
| `expect_column_most_common_value_to_be_in_set` | `{"column":"x","value_set":[1]}` |
| `expect_column_pair_values_a_to_be_greater_than_b` | `{"column_A":"x","column_B":"y","or_equal":true}` |
| `expect_column_pair_values_to_be_equal` | `{"column_A":"x","column_B":"y"}` |
| `expect_column_pair_values_to_be_in_set` | `{"column_A":"x","column_B":"y","value_pairs_set":[[1,1],[2,3]]}` |
| `expect_column_proportion_of_non_null_values_to_be_between` | `{"column":"x","min_value":0.8}` |
| `expect_column_proportion_of_unique_values_to_be_between` | `{"column":"x","min_value":0.8}` |
| `expect_column_quantile_values_to_be_between` | `{"column":"x","quantile_ranges":{"quantiles":[0.25,0.5,0.75],"value_ranges":[[1,1],[1,2],[2,3]]}}` |
| `expect_column_stdev_to_be_between` | `{"column":"x","max_value":3}` |
| `expect_column_sum_to_be_between` | `{"column":"x","min_value":24}` |
| `expect_column_to_exist` | `{"column":"y","column_index":1}` |
| `expect_column_type_to_be` | `{"column":"x","type_":"float64"}` |
| `expect_column_unique_value_count_to_be_between` | `{"column":"x","min_value":3}` |
| `expect_column_value_lengths_to_be_between` | `{"column":"code","min_value":3}` |
| `expect_column_value_lengths_to_equal` | `{"column":"code","value":2}` |
| `expect_column_value_z_scores_to_be_less_than` | `{"column":"x","threshold":1,"double_sided":true}` |
| `expect_column_values_to_be_between` | `{"column":"x","min_value":1,"max_value":2,"strict_min":true}` |
| `expect_column_values_to_be_dateutil_parseable` | `{"column":"date"}` |
| `expect_column_values_to_be_decreasing` | `{"column":"x"}` |
| `expect_column_values_to_be_in_set` | `{"column":"x","mostly":0.75,"value_set":[1,2]}` |
| `expect_column_values_to_be_in_type_list` | `{"column":"x","type_list":["float64"]}` |
| `expect_column_values_to_be_increasing` | `{"column":"x","strictly":true}` |
| `expect_column_values_to_be_json_parseable` | `{"column":"payload"}` |
| `expect_column_values_to_be_null` | `{"column":"x"}` |
| `expect_column_values_to_be_of_type` | `{"column":"x","type_":"float64"}` |
| `expect_column_values_to_be_unique` | `{"column":"x"}` |
| `expect_column_values_to_match_json_schema` | `{"column":"payload","json_schema":{"type":"object","properties":{"n":{"type":"number"}},"required":["n"]}}` |
| `expect_column_values_to_match_like_pattern` | `{"column":"code","like_pattern":"A%"}` |
| `expect_column_values_to_match_like_pattern_list` | `{"column":"code","like_pattern_list":["A%","B%"]}` |
| `expect_column_values_to_match_regex` | `{"column":"code","regex":"^A"}` |
| `expect_column_values_to_match_regex_list` | `{"column":"code","regex_list":["A","2"],"match_on":"all"}` |
| `expect_column_values_to_match_strftime_format` | `{"column":"date","strftime_format":"%Y-%m-%d"}` |
| `expect_column_values_to_not_be_in_set` | `{"column":"x","value_set":[1]}` |
| `expect_column_values_to_not_be_null` | `{"column":"x","mostly":0.8}` |
| `expect_column_values_to_not_be_outliers` | `{"column":"x"}` |
| `expect_column_values_to_not_match_like_pattern` | `{"column":"code","like_pattern":"%X"}` |
| `expect_column_values_to_not_match_like_pattern_list` | `{"column":"code","like_pattern_list":["A%","B%"]}` |
| `expect_column_values_to_not_match_regex` | `{"column":"code","regex":"^Z"}` |
| `expect_column_values_to_not_match_regex_list` | `{"column":"code","regex_list":["A","2"]}` |
| `expect_compound_columns_to_be_unique` | `{"column_list":["x","y"]}` |
| `expect_multicolumn_sum_to_equal` | `{"column_list":["x","y"],"sum_total":2}` |
| `expect_multicolumn_values_to_be_equal` | `{"column_list":["x","y"]}` |
| `expect_multicolumn_values_to_be_unique` | `{"column_list":["x","y"]}` |
| `expect_query_results_to_match_comparison` | `{"base_query":"SELECT code FROM inventory","comparison_query":"SELECT item FROM catalog","comparison_data_source_name":"archive","mostly":0.5}` |
| `expect_select_column_values_to_be_unique_within_record` | `{"column_list":["x","y"]}` |
| `expect_table_column_count_to_be_between` | `{"max_value":6}` |
| `expect_table_column_count_to_equal` | `{"value":4}` |
| `expect_table_columns_to_match_ordered_list` | `{"column_list":["y","x","code","date","payload"]}` |
| `expect_table_columns_to_match_set` | `{"column_set":["x","y"],"exact_match":false}` |
| `expect_table_row_count_to_be_between` | `{"min_value":5,"strict_min":true}` |
| `expect_table_row_count_to_equal` | `{"value":5}` |
| `expect_table_row_count_to_equal_other_table` | `{"other_table_name":"catalog"}` |
