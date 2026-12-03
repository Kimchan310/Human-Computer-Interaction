[준비]
pip install requests beautifulsoup4

[첫 번째 사람: ids_part1.txt]
python crawl_monthly_sample.py --year 2025 --id-file ids_part1.txt -o monthly_posts_2025_part1
python crawl_monthly_sample.py --year 2024 --id-file ids_part1.txt -o monthly_posts_2024_part1

[두 번째 사람: ids_part2.txt]
python crawl_monthly_sample.py --year 2025 --id-file ids_part2.txt -o monthly_posts_2025_part2
python crawl_monthly_sample.py --year 2024 --id-file ids_part2.txt -o monthly_posts_2024_part2

- 세 파일(py, txt)을 같은 폴더에 두고 그 폴더에서 실행
- 중간에 끊기면 같은 명령을 다시 실행하면 이어서 진행
- 2026년 글은 수집하지 않음 (이미 DB 있음)
