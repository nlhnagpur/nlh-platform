# CI payroll: the rules (per-student monthly appointments)

1. **Pay basis.** A CI on "per student / month" earns the appointment rate for each child's month of **22 attended sessions**. Unmarked or absent sessions do not count.
2. **A month starts** on the child's enrolment date, and again on every renewal start date recorded on their invoices (`period_start`).
3. **A month completes** on the child's 22nd attended session (all CIs together). It is paid **once, in the payroll month that 22nd session falls in**.
4. **The CI's share** is (sessions they took in that month, including earlier calendar months) / 22 x rate, so a CI who takes over mid-month gets their share and the earlier CI theirs.
5. **Hours.** A session counts for its length: a 2-hour batch session counts twice.
6. **Unfinished months** pay nothing and show as "month not completed, x of 22" with the sessions carried forward.
7. **After the 22nd.** A CI's own sessions after a child's 22nd and before the next renewal carry into the next month (counted as its first sessions). Other CIs' sessions in that gap are free.
8. **Early renewal / CI left.** A month cut short before 22 is paid pro-rata for the sessions the CI took, in the month of their last session.
9. **Data it relies on:** batch assignment dates (`batch_students.assigned_at/removed_at`), attendance, renewal `period_start` on invoices. Wrong dates there give wrong pay; fix the record, not the sheet.
