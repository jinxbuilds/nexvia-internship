import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { instructor } from "../api/endpoints";
import { Card, PageHeader, errorMessage } from "../components/ui";
import { CourseForm } from "./CourseForm";

export function NewCoursePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="max-w-3xl">
      <Link to="/teach" className="text-sm text-indigo-700 hover:underline">
        ← My courses
      </Link>
      <PageHeader title="New course" />
      <Card className="p-6">
        <CourseForm
          submitLabel="Create course"
          error={error}
          onSubmit={async (fields) => {
            setError(null);
            try {
              const course = await instructor.createCourse(fields);
              await queryClient.invalidateQueries({ queryKey: ["instructor", "courses"] });
              navigate(`/teach/courses/${course.id}`, { replace: true });
              return true;
            } catch (err) {
              setError(errorMessage(err));
              return false;
            }
          }}
        />
      </Card>
    </div>
  );
}
